import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { ADOPT, aggregate, labVariants, LAB_PREFIX, type LabRow } from "@/lib/ta/lab";
import { ensureEngineConfig } from "@/lib/engine-config";
import { selectAll } from "@/lib/db-pages";
import { cdnCached } from "@/lib/http-cache";

export const dynamic = "force-dynamic";

export type { VariantAgg } from "@/lib/ta/lab";

/**
 * Aggregates engine_lab rows per variant (pooled trades, so big charts weigh more) and lists the best/worst charts under
 * production rules. Stage 60: variants follow the live rules, comparisons use only charts re-tested since the last rule
 * change (once enough are), and the response says what the Lab adopted and when.
 */
async function handleGET() {
  const sb = supabaseAdmin();
  if (!sb) return NextResponse.json({ variants: [], charts: [], note: "Needs the worker (SUPABASE_SERVICE_ROLE_KEY)." });
  const live = await ensureEngineConfig();
  const variants = labVariants(live);
  const [data, { data: cfg }, { data: hist }] = await Promise.all([
    selectAll<LabRow & { symbol: string; win_rate: number | null }>((from, to) => sb.from("engine_lab").select("asset_key, symbol, timeframe, variant, filled, wins, losses, expired, win_rate, expectancy_r, profit_factor, updated_at").like("variant", `${LAB_PREFIX}%`).order("asset_key").order("timeframe").order("variant").range(from, to)).catch(() => []),
    sb.from("engine_config").select("updated_at, updated_by, note").eq("key", "gates").maybeSingle(),
    sb.from("engine_config_history").select("changed_at, changed_by, note").eq("key", "gates").order("changed_at", { ascending: false }).limit(10),
  ]);
  const all = data;
  const changedAt = cfg?.updated_at ? Date.parse(cfg.updated_at) : 0;
  const since = all.filter((r) => Date.parse(r.updated_at) > changedAt);
  const sinceCharts = new Set(since.filter((r) => r.variant === `${LAB_PREFIX}production`).map((r) => `${r.asset_key}|${r.timeframe}`)).size;
  // Until enough charts are re-tested under the current rules, show everything (marked as mixed on the page).
  const rows = sinceCharts >= 20 ? since : all;
  const prod = rows.filter((r) => r.variant === `${LAB_PREFIX}production` && (r.filled ?? 0) >= 6).map((r) => ({ assetKey: r.asset_key, symbol: r.symbol, timeframe: r.timeframe, filled: r.filled, winRate: r.win_rate == null ? null : Number(r.win_rate), expectancyR: r.expectancy_r == null ? null : Number(r.expectancy_r), updatedAt: r.updated_at }));
  prod.sort((a, b) => (b.expectancyR ?? -9) - (a.expectancyR ?? -9));
  const updated = rows.reduce((m, r) => Math.max(m, Date.parse(r.updated_at)), 0);
  return NextResponse.json({
    variants: aggregate(rows, variants), newest: aggregate(rows, variants, "new").map((v) => ({ id: v.id, filled: v.filled, winRate: v.winRate, expectancyR: v.expectancyR })), best: prod.slice(0, 12), worst: prod.slice(-12).reverse(),
    coverage: new Set(rows.filter((r) => r.variant === `${LAB_PREFIX}production`).map((r) => `${r.asset_key}|${r.timeframe}`)).size, updatedAt: updated || null,
    live: { lean: live.lean, withTrend: live.withTrend, deviation: live.deviation, retest: live.retest, rangeMode: live.rangeMode, btcMode: live.btcMode, tp2Min: live.tp2Min, plan: live.plan, trendStretch: live.trendStretch, band: live.band },
    rulesChangedAt: changedAt || null, retestedSinceChange: sinceCharts, mixed: rows === all && changedAt > 0,
    adopt: { ...ADOPT, auto: process.env.ENGINE_AUTO_ADOPT !== "off" },
    history: (hist ?? []).map((h) => ({ at: h.changed_at, by: h.changed_by, note: h.note })),
  });
}

// Stage 60.1: served from Vercel's CDN for 1800 s (it reads every Lab result, and those change slowly) (see src/lib/http-cache.ts).
export const GET = cdnCached(handleGET, 1800);

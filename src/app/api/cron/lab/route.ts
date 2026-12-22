import { NextResponse } from "next/server";
import { cronAuthorized, supabaseAdmin } from "@/lib/supabase/admin";
import { getMarkets } from "@/lib/providers/coingecko";
import { getOhlcv } from "@/lib/market/ohlcv";
import { backtest } from "@/lib/ta/backtest";
import { aggregate, decideAdoption, labVariants, LAB_NEW, LAB_PREFIX, NEW_SHARE, type LabRow } from "@/lib/ta/lab";
import { closedCandles } from "@/lib/ta/resample";
import { selectAll } from "@/lib/db-pages";
import { ensureEngineConfig, invalidateEngineConfig, sanitize } from "@/lib/engine-config";
import { safe } from "@/lib/fetch";
import { TF_MS, type Timeframe } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const TFS: Timeframe[] = ["1h", "4h", "1d"];
const EXCL = /^(USDT|USDC|DAI|FDUSD|TUSD|PYUSD|USDE|USDS|WBTC|WETH|STETH|WSTETH|CBBTC|RETH|WEETH|WBETH|XAUT|PAXG|USD1|RLUSD)$/i;

/**
 * Engine Lab worker: backtests every rule variant on the stalest coin/timeframes (top 40 by market cap),
 * 45 s budget per call, results upserted into engine_lab. One full pass takes a few hours; rows older
 * than 48 h, or older than the last rule change, are refreshed first.
 *
 * Stage 60: the variants are built from the LIVE rules (one change each), BTC's daily candles are passed in so the
 * BTC rule applies at each signal's time, and once every chart has been re-tested under the current rules the Lab
 * adopts the single best rule change that clears every guardrail (decideAdoption). ENGINE_AUTO_ADOPT=off disables
 * adoption (the results still show on the Lab page).
 */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const sb = supabaseAdmin();
  if (!sb) return NextResponse.json({ error: "SUPABASE_SERVICE_ROLE_KEY not set" }, { status: 501 });
  const started = Date.now();
  const BUDGET = Number(new URL(req.url).searchParams.get("budget") ?? 45_000);
  const live = await ensureEngineConfig();
  const variants = labVariants(live);
  const { data: cfg } = await sb.from("engine_config").select("value, updated_at").eq("key", "gates").maybeSingle();
  const changedAt = cfg?.updated_at ? Date.parse(cfg.updated_at) : 0;
  const [top, btcR] = await Promise.all([safe(getMarkets(1, 60, false)), safe(getOhlcv({ symbol: "BTC", coingeckoId: "bitcoin" }, "1d", 500))]);
  if (!top.ok) return NextResponse.json({ error: top.error }, { status: 502 });
  const btc = btcR.ok && btcR.data.quality === "verified" ? btcR.data.candles : [];
  const coins = top.data.filter((c) => !EXCL.test(c.symbol)).slice(0, 40);
  const freshSince = new Date(Math.max(Date.now() - 48 * 3600_000, changedAt)).toISOString();
  const { data: fresh } = await sb.from("engine_lab").select("asset_key, timeframe").eq("variant", `${LAB_PREFIX}production`).gt("updated_at", freshSince);
  const done = new Set((fresh ?? []).map((r) => `${r.asset_key}|${r.timeframe}`));
  const queue: { id: string; symbol: string; tf: Timeframe }[] = [];
  for (const c of coins) for (const tf of TFS) if (!done.has(`cg:${c.id}|${tf}`)) queue.push({ id: c.id, symbol: c.symbol, tf });
  let processed = 0, attempted = 0;
  const rows: Record<string, unknown>[] = [];
  for (const q of queue) {
    if (Date.now() - started > BUDGET - 12_000) break;
    attempted++; // charts without usable candles count as done for this pass (they are retried next pass)
    const r = await safe(getOhlcv({ symbol: q.symbol, coingeckoId: q.id }, q.tf, 500));
    if (!r.ok || r.data.quality !== "verified" || r.data.candles.length < 200) continue;
    processed++;
    const candles = closedCandles(r.data.candles, TF_MS[q.tf]);
    const splitAt = candles[Math.floor(candles.length * (1 - NEW_SHARE))].time;
    const at = new Date().toISOString();
    for (const v of variants) {
      const b = backtest(q.tf, candles, { ...v.opts, step: 2, minHistory: 200, maxHold: 30, btc, symbol: q.symbol, splitAt });
      const n = b.recent!;
      rows.push({ asset_key: `cg:${q.id}`, symbol: q.symbol, timeframe: q.tf, variant: `${LAB_PREFIX}${v.id}${LAB_NEW}`, candles: b.candles, signals: n.filled, filled: n.filled, wins: n.wins, losses: n.losses, expired: n.expired, win_rate: null, expectancy_r: n.expectancyR, profit_factor: null, max_dd_r: null, updated_at: at });
      rows.push({ asset_key: `cg:${q.id}`, symbol: q.symbol, timeframe: q.tf, variant: `${LAB_PREFIX}${v.id}`, candles: b.candles, signals: b.signals, filled: b.filled, wins: b.wins, losses: b.losses, expired: b.expired, win_rate: b.winRate, expectancy_r: b.expectancyR, profit_factor: b.profitFactor, max_dd_r: b.maxDrawdownR, updated_at: new Date().toISOString() });
    }
  }
  // The backtests above keep the CPU busy for many seconds, so the idle database connection may have been closed by the
  // server in the meantime ("fetch failed: other side closed"). Write in chunks and retry a chunk once on that error.
  for (let i = 0; i < rows.length; i += 400) {
    const chunk = rows.slice(i, i + 400);
    let { error } = await sb.from("engine_lab").upsert(chunk, { onConflict: "asset_key,timeframe,variant" });
    if (error && /fetch failed|socket|closed/i.test(error.message)) ({ error } = await sb.from("engine_lab").upsert(chunk, { onConflict: "asset_key,timeframe,variant" }));
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Results measured the old way (before stage 61) are never read again.
  if (processed) await sb.from("engine_lab").delete().not("variant", "like", `${LAB_PREFIX}%`);

  // ---- Automatic adoption: one rule change at a time, only on charts re-tested under the current rules ----
  let adoption: unknown = null;
  // Stage 60.1: reading every result is the Lab's biggest database read, so it only happens once a full re-test pass is
  // done (nothing left in the queue), right when it finishes and then at most every 6 hours.
  const remaining = queue.length - attempted;
  let due = false;
  if (process.env.ENGINE_AUTO_ADOPT !== "off" && remaining === 0) {
    const { data: mark } = await sb.from("api_cache").select("fetched_at").eq("key", "lab:adopt-check").maybeSingle();
    due = processed > 0 || !mark || Date.now() - Date.parse(mark.fetched_at) > 6 * 3_600_000;
    if (due) await sb.from("api_cache").upsert({ key: "lab:adopt-check", value: { at: new Date().toISOString() }, fetched_at: new Date().toISOString() });
  }
  if (due) {
    // Paged: the API returns at most 1000 rows per request, and one pass is well over that.
    const since = new Date(Math.max(changedAt, Date.now() - 72 * 3600_000)).toISOString();
    const recent = await selectAll<LabRow>((from, to) => sb.from("engine_lab").select("asset_key, timeframe, variant, filled, wins, losses, expired, expectancy_r, profit_factor, updated_at").like("variant", `${LAB_PREFIX}%`).gt("updated_at", since).order("asset_key").order("timeframe").order("variant").range(from, to));
    const charts = new Set(recent.filter((r) => r.variant === `${LAB_PREFIX}production`).map((r) => `${r.asset_key}|${r.timeframe}`)).size;
    const pick = decideAdoption(aggregate(recent, variants), variants, { newer: aggregate(recent, variants, "new"), charts, hoursSinceChange: changedAt ? (Date.now() - changedAt) / 3_600_000 : 1e9 });
    if (pick) {
      const value = sanitize({ ...((cfg?.value as Record<string, unknown>) ?? {}), ...pick.variant.patch });
      const note = `Adopted automatically by the Engine Lab: ${pick.variant.label.replace(/^With: /, "switched on ").replace(/^Without: /, "switched off ")}. Over ${charts} re-tested charts it made ${pick.agg.expectancyR}R per trade (${pick.agg.filled} trades, ${pick.agg.winRate}% winners) against ${pick.prod.expectancyR}R for the rules before (${pick.prod.filled} trades, ${pick.prod.winRate}% winners): +${pick.gainR}R per trade.`;
      const up = await sb.from("engine_config").upsert({ key: "gates", value, note, updated_at: new Date().toISOString(), updated_by: "engine-lab" });
      if (!up.error) {
        await sb.from("engine_config_history").insert({ key: "gates", value, note, changed_by: "engine-lab" });
        invalidateEngineConfig();
        adoption = { adopted: pick.variant.id, gainR: pick.gainR, note };
      } else adoption = { error: up.error.message };
    } else adoption = { adopted: null, charts };
  } else adoption = { adopted: null, note: remaining ? `waiting for the re-test pass (${remaining} charts left)` : "checked within the last 6 hours" };
  return NextResponse.json({ ok: true, processed, remaining, variants: variants.length, btcCandles: btc.length, adoption, seconds: Math.round((Date.now() - started) / 1000) });
}

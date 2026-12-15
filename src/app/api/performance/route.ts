import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { cdnCached } from "@/lib/http-cache";

export const dynamic = "force-dynamic";

/** Public engine hit-rate stats from signal_log, grouped by timeframe, kind and side. */
async function handleGET(req: NextRequest) {
  const sb = supabaseAdmin();
  if (!sb) return NextResponse.json({ error: "not configured", groups: [] }, { status: 501 });
  const asset = req.nextUrl.searchParams.get("asset");
  let q = sb.from("signal_log").select("timeframe, kind, side, outcome, outcome_at, max_favorable_pct, max_adverse_pct, emitted_at, symbol, entry, tp1, sl1, asset_key, engine_version, htf_aligned, venue").order("emitted_at", { ascending: false }).limit(5000);
  if (asset) q = q.eq("asset_key", asset);
  const { data, error } = await q;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const rows = data ?? [];
  const groupBy = (keyFn: (r: (typeof rows)[number]) => string) => {
    const m = new Map<string, { key: string; total: number; open: number; tp1: number; tp2: number; tp3: number; sl: number; expired: number; avgMfe: number; avgMae: number }>();
    for (const r of rows) {
      const k = keyFn(r);
      const g = m.get(k) ?? { key: k, total: 0, open: 0, tp1: 0, tp2: 0, tp3: 0, sl: 0, expired: 0, avgMfe: 0, avgMae: 0 };
      g.total++;
      const o = r.outcome_at ? r.outcome : r.outcome ?? "open";
      if (!r.outcome_at && !r.outcome) g.open++;
      else if (o === "tp1") g.tp1++;
      else if (o === "tp2") g.tp2++;
      else if (o === "tp3") g.tp3++;
      else if (o === "sl") g.sl++;
      else if (o === "expired") g.expired++;
      g.avgMfe += r.max_favorable_pct ?? 0;
      g.avgMae += r.max_adverse_pct ?? 0;
      m.set(k, g);
    }
    return [...m.values()].map((g) => ({ ...g, avgMfe: +(g.avgMfe / g.total).toFixed(2), avgMae: +(g.avgMae / g.total).toFixed(2), winRate: g.total - g.open ? Math.round(((g.tp1 + g.tp2 + g.tp3) / (g.total - g.open)) * 100) : null }));
  };
  return NextResponse.json({
    total: rows.length,
    byTimeframe: groupBy((r) => r.timeframe),
    byKind: groupBy((r) => r.kind),
    bySide: groupBy((r) => r.side),
    byEngine: groupBy((r) => ((r as { engine_version?: number }).engine_version ?? 1) >= 2 ? "v2 gates (stage 19+)" : "v1 (before stage 19)"),
    byHtf: groupBy((r) => { const h = (r as { htf_aligned?: boolean | null }).htf_aligned; return h == null ? "no higher-tf data" : h ? "higher tf agrees" : "against higher tf"; }),
    byKindEngine: groupBy((r) => `${r.kind} · ${((r as { engine_version?: number }).engine_version ?? 1) >= 2 ? "v2" : "v1"}`),
    recent: rows.slice(0, 50),
  });
}

// Stage 60.1: served from Vercel's CDN for 300 s (see src/lib/http-cache.ts).
export const GET = cdnCached(handleGET, 300);

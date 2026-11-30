import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { ensureEngineConfig } from "@/lib/engine-config";
import { analyzeTimeframe } from "@/lib/ta/analysis";
import { thaw, type FrozenSetup } from "@/lib/market/signal-state";
import { stockCandles, stockInstruments, type StockTf } from "@/lib/stocks/data";
import { BUILTIN, fromBinance, sessionOf, CLASS_LABEL } from "@/lib/stocks/instruments";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Stage 57.2: everything the stock chart page needs for one contract and timeframe. Candles (Binance, else the real
 * market), the engine's analysis on them, and the screener row. When the contract is a live call, the chart draws
 * the call's own levels (the ones members received), not a fresh read.
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const contract = (sp.get("contract") ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const tf = (["1h", "4h", "1d"].includes(sp.get("tf") ?? "") ? sp.get("tf") : "4h") as StockTf;
  const { list } = await stockInstruments().catch(() => ({ list: BUILTIN }));
  const inst = list.find((i) => i.binance === contract) ?? BUILTIN.find((i) => i.binance === contract) ?? fromBinance(contract);
  if (!inst) return NextResponse.json({ error: "Unknown contract" }, { status: 404 });
  await ensureEngineConfig().catch(() => {});
  const sb = supabaseAdmin();
  const [k, rowRes] = await Promise.all([
    stockCandles(inst, tf, 300),
    sb ? sb.from("stock_metrics").select("category, category_since, detail, source, updated_at, change_24h_pct, bt_n, bt_winrate").eq("asset_key", `stk:${inst.binance}`).eq("timeframe", tf).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  const row = (rowRes as { data: { category?: string; category_since?: string | null; detail?: { setup?: FrozenSetup | null; qualifies?: string[]; watch?: { what: string; why: string; needs: string }[] } | null; updated_at?: string; change_24h_pct?: number | null; bt_n?: number | null; bt_winrate?: number | null } | null }).data;
  const analysis = k.candles.length >= 60 ? analyzeTimeframe(tf, k.candles) : null;
  const live = row?.category === "confirmed" && row.detail?.setup ? thaw(row.detail.setup) : null;
  if (analysis && live) analysis.setup = live;
  const session = sessionOf(inst.market);
  return NextResponse.json({
    inst: { ...inst, classLabel: CLASS_LABEL[inst.cls] }, tf, candles: k.candles, source: k.source, note: k.note ?? null,
    analysis, call: live ? { since: row?.category_since ?? null, setup: live, qualifies: row?.detail?.qualifies ?? [] } : null,
    category: row?.category ?? "none", watch: row?.detail?.watch ?? [], change24h: row?.change_24h_pct ?? null,
    record: row?.bt_n != null ? { n: row.bt_n, winRate: row.bt_winrate } : null,
    session, updatedAt: row?.updated_at ?? null,
  });
}

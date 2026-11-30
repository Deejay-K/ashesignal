import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { marketRegime } from "@/lib/market/regime";
import { safe } from "@/lib/fetch";
import { stockHealth } from "@/lib/stocks/data";

export const dynamic = "force-dynamic";

/** Stage 57: the Stocks section's data. Every contract on one timeframe, plus whether crypto is choppy right now. */
export async function GET(req: NextRequest) {
  const sb = supabaseAdmin();
  if (!sb) return NextResponse.json({ rows: [], note: "The Stocks section needs the worker (SUPABASE_SERVICE_ROLE_KEY)." });
  const tf = ["1h", "4h", "1d"].includes(req.nextUrl.searchParams.get("tf") ?? "") ? req.nextUrl.searchParams.get("tf")! : "4h";
  const [{ data, error }, regime, health] = await Promise.all([
    sb.from("stock_metrics").select("asset_key, timeframe, binance_symbol, symbol, name, asset_class, tab, market, source, session_open, session_label, price, change_24h_pct, score, outlook, rsi, trend, category, category_since, watch_reasons, detail, setup_side, setup_kind, setup_rr, setup_confidence, bt_n, bt_winrate, updated_at").eq("timeframe", tf).limit(500),
    safe(marketRegime()),
    safe(stockHealth()),
  ]);
  if (error) return NextResponse.json({ rows: [], tf, note: /does not exist|schema cache/i.test(error.message) ? "Stocks need one database update: run supabase/stage57.sql in Supabase." : error.message });
  const newest = (data ?? []).reduce((m, r) => Math.max(m, Date.parse(r.updated_at)), 0);
  const r = regime.ok ? regime.data : null;
  return NextResponse.json({
    rows: data ?? [], tf, updatedAt: newest || null,
    crypto: r ? { label: r.label, headline: r.headline } : null,
    source: health.ok ? { source: health.data.source, list: health.data.listSource, at: health.data.at, binanceBlocked: health.data.binanceBlocked } : null,
  });
}

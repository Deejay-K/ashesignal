import { NextResponse } from "next/server";
import { cronAuthorized, supabaseAdmin } from "@/lib/supabase/admin";
import { ensureEngineConfig } from "@/lib/engine-config";
import { marketRegime } from "@/lib/market/regime";
import { safe } from "@/lib/fetch";
import { screenStocks } from "@/lib/stocks/screen";
import { runStockFollowups } from "@/lib/stocks/followups";
import { deliverQueued } from "@/lib/delivery";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Stage 57, every 5 minutes: scans one batch of Binance's stock, ETF, commodity and currency futures (the batch
 * rotates), queues new stock calls in the signals ledger and sends them right away, then sends follow-ups (zone, TP,
 * stop, cancelled) for open stock calls. ?all=1 scans every contract at once (slow; for a manual check).
 */
export async function GET(req: Request) {
  const t0 = Date.now();
  await ensureEngineConfig();
  if (!cronAuthorized(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const sb = supabaseAdmin();
  if (!sb) return NextResponse.json({ error: "SUPABASE_SERVICE_ROLE_KEY not set" }, { status: 501 });
  const url = new URL(req.url);
  const crypto = await safe(marketRegime());
  let scan: unknown, deliver: unknown = null, followups: unknown = null;
  try {
    const r = await screenStocks(sb, { all: url.searchParams.get("all") === "1", batch: url.searchParams.get("batch") != null ? Number(url.searchParams.get("batch")) : null, cryptoRegime: crypto.ok && crypto.data ? { label: crypto.data.label, headline: crypto.data.headline } : null });
    scan = r;
    if (r.queued && Date.now() - t0 < 30_000) deliver = await deliverQueued(sb, Math.max(5_000, 45_000 - (Date.now() - t0))).catch((e) => ({ error: (e as Error).message }));
  } catch (e) {
    console.error(`[stocks] scan failed: ${(e as Error).message}`);
    scan = { error: (e as Error).message };
  }
  if (Date.now() - t0 < 45_000) followups = await runStockFollowups(sb, Math.min(12_000, 55_000 - (Date.now() - t0))).catch((e) => ({ error: (e as Error).message }));
  const failed = !!(scan as { error?: string }).error;
  return NextResponse.json({ ok: !failed, scan, deliver, followups, at: new Date().toISOString() }, { status: failed ? 500 : 200 });
}

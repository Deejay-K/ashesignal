// Stage 60 - BTC as a risk dial, not a direction switch. Pure functions shared by the live screener (market/regime.ts)
// and the backtests (ta/backtest.ts), so the Engine Lab tests exactly the rule that runs live.

import { findPivots } from "./levels";
import type { Candle } from "@/lib/types";

type Trend = "up" | "down" | "sideways";

/** Pure: BTC's daily structure from its last two swing highs and lows (3 candles each side), and its last daily move. */
export function btcDaily(daily: Candle[]): { structure: Trend; change1d: number | null; shock: boolean } {
  const n = daily.length;
  const change1d = n >= 2 ? ((daily[n - 1].close / daily[n - 2].close) - 1) * 100 : null;
  const piv = findPivots(daily.slice(-150), 3, 3);
  const hs = piv.filter((p) => p.kind === "high").slice(-2), ls = piv.filter((p) => p.kind === "low").slice(-2);
  let structure: Trend = "sideways";
  if (hs.length === 2 && ls.length === 2) {
    if (hs[1].price > hs[0].price && ls[1].price > ls[0].price) structure = "up";
    else if (hs[1].price < hs[0].price && ls[1].price < ls[0].price) structure = "down";
  }
  // A close back below the last higher low (or above the last lower high) ends the structure early.
  const last = n ? daily[n - 1].close : 0;
  if (structure === "up" && ls.length && last < ls[ls.length - 1].price) structure = "sideways";
  if (structure === "down" && hs.length && last > hs[hs.length - 1].price) structure = "sideways";
  return { structure, change1d: change1d == null ? null : Math.round(change1d * 10) / 10, shock: change1d != null && change1d <= -7 };
}

export interface BtcVerdict { ok: boolean; reason: string | null; /** Dial mode: extra score points this setup needs beyond the band (0 = none). */ bandBoost?: number; note?: string | null }

/**
 * Pure: the dial. Each coin's own chart picks the side; BTC only raises the bar for trades against it.
 *   - BTC fell 7% or more on its last day (a shock): new longs pause for that day (event protection).
 *   - Against BTC's daily structure: the setup needs 10 more score points and is flagged for half size, unless the coin
 *     is clearly decoupled (30-day move at least 10 points better than BTC for a long, 10 worse for a short) or, for
 *     longs, breadth is strong (55%+ of the top 100 up over 30 days).
 */
export function btcDial(b: { structure: Trend; shock?: boolean; breadthUp?: number | null }, isBtc: boolean, side: "LONG" | "SHORT", rs30: number | null | undefined): BtcVerdict {
  if (isBtc) return { ok: true, reason: null };
  if (b.shock && side === "LONG") return { ok: false, reason: "BTC dropped 7% or more on its last daily candle: new longs pause for a day (shock protection, not a trend call)." };
  const against = (side === "LONG" && b.structure === "down") || (side === "SHORT" && b.structure === "up");
  if (!against) return { ok: true, reason: null };
  if (rs30 != null && (side === "LONG" ? rs30 >= 10 : rs30 <= -10)) return { ok: true, reason: null, note: `Against BTC's daily ${b.structure}trend, but this coin is ${side === "LONG" ? "outperforming" : "underperforming"} BTC by ${Math.abs(Math.round(rs30))} points over 30 days: decoupled, so BTC does not raise the bar.` };
  if (side === "LONG" && (b.breadthUp ?? 0) >= 55) return { ok: true, reason: null, note: `BTC's daily structure is down, but ${b.breadthUp}% of the top 100 are up over 30 days: alts are holding up, so BTC does not raise the bar.` };
  return { ok: true, reason: null, bandBoost: 10, note: `Against BTC's daily ${b.structure}trend: this ${side.toLowerCase()} needed a score 10 points beyond the band, and half the usual size.` };
}


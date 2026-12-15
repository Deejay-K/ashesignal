// Stage 60 - price-action triggers, each defined precisely so the Engine Lab can backtest it on its own.
// All functions are pure and look only at candles that have closed (the last candle in the array is the latest close).
//
//   Failed breakout (deviation): price pokes through a tested level, then closes back inside within 1 to 3 candles,
//     and volume fades (the latest candle's volume is at most the poke candle's). Trade back into the range, with the
//     stop just beyond the wick.
//   Liquidity sweep: one candle wicks beyond the obvious swing high or low of the last 30 candles, then closes back
//     inside on that same candle. Enter after the close (never on the wick).
//   Breakout and retest: a level broken 3 to 12 candles ago by a close on at least 1.5x volume, price came back to
//     within 0.35 ATR of it, and every close since held beyond it. Trade with the breakout. A close back through the
//     level by more than 0.2 ATR is a failed breakout instead, which arms the opposite side.
//   Range edge: when the chart has no trend and a range at least 3 ATR tall, longs only in the bottom quarter on a
//     green close, shorts only in the top quarter on a red close; the middle half is skipped.

import type { Candle } from "@/lib/types";
import type { Level, Pivot } from "./levels";
import { fmt } from "./patterns";

export type PaKind = "deviation" | "sweep" | "retest" | "failed-retest" | "range-edge";
export interface PaSignal {
  kind: PaKind;
  side: "LONG" | "SHORT";
  /** The level the event happened at. */
  level: number;
  /** Stop anchor: the wick extreme for deviations and sweeps, the level for retests, the range edge for ranges. */
  stopAnchor: number;
  note: string;
}

export const PA_LABEL: Record<PaKind, string> = {
  deviation: "Failed breakout",
  sweep: "Liquidity sweep",
  retest: "Breakout and retest",
  "failed-retest": "Failed retest (false breakout)",
  "range-edge": "Range edge",
};

/** Failed breakout of a tested level (2+ touches), closed back inside within 1 to 3 candles, volume fading. */
export function detectDeviation(c: Candle[], levels: Level[], atr: number): PaSignal | null {
  const n = c.length;
  if (n < 10 || !(atr > 0)) return null;
  const last = c[n - 1];
  const tested = levels.filter((l) => l.touches >= 2);
  for (let back = 1; back <= 3; back++) {
    const k = n - back; // the candle that poked through
    const poke = c[k];
    for (const l of tested) {
      // Bearish: poked above, and the latest close is back below the level.
      if (poke.high > l.price + 0.1 * atr && c[k - 1].close <= l.price && last.close < l.price && last.volume <= poke.volume) {
        const wick = Math.max(...c.slice(k, n).map((x) => x.high));
        return { kind: "deviation", side: "SHORT", level: l.price, stopAnchor: wick, note: `Failed breakout above ${fmt(l.price)} (${l.touches} touches): price poked to ${fmt(wick)}, closed back below within ${back} candle${back === 1 ? "" : "s"}, and volume faded.` };
      }
      // Bullish: poked below, and the latest close is back above.
      if (poke.low < l.price - 0.1 * atr && c[k - 1].close >= l.price && last.close > l.price && last.volume <= poke.volume) {
        const wick = Math.min(...c.slice(k, n).map((x) => x.low));
        return { kind: "deviation", side: "LONG", level: l.price, stopAnchor: wick, note: `Failed breakdown below ${fmt(l.price)} (${l.touches} touches): price poked to ${fmt(wick)}, closed back above within ${back} candle${back === 1 ? "" : "s"}, and volume faded.` };
      }
    }
  }
  return null;
}

/** One-candle sweep of the obvious swing high or low of the previous 30 candles, closed back inside. */
export function detectSweep(c: Candle[], pivots: Pivot[], atr: number): PaSignal | null {
  const n = c.length;
  if (n < 35 || !(atr > 0)) return null;
  const last = c[n - 1];
  const recent = pivots.filter((p) => p.index >= n - 31 && p.index <= n - 3);
  const highs = recent.filter((p) => p.kind === "high");
  const lows = recent.filter((p) => p.kind === "low");
  const top = highs.length ? Math.max(...highs.map((p) => p.price)) : null;
  const bottom = lows.length ? Math.min(...lows.map((p) => p.price)) : null;
  if (top != null && last.high > top + 0.05 * atr && last.close < top && last.close < last.open) {
    return { kind: "sweep", side: "SHORT", level: top, stopAnchor: last.high, note: `Liquidity sweep: the last candle wicked above the 30-candle swing high ${fmt(top)} to ${fmt(last.high)} and closed back below it, red.` };
  }
  if (bottom != null && last.low < bottom - 0.05 * atr && last.close > bottom && last.close > last.open) {
    return { kind: "sweep", side: "LONG", level: bottom, stopAnchor: last.low, note: `Liquidity sweep: the last candle wicked below the 30-candle swing low ${fmt(bottom)} to ${fmt(last.low)} and closed back above it, green.` };
  }
  return null;
}

/** Breakout 3 to 12 candles ago on 1.5x volume, retested within 0.35 ATR, holding; or the same break failing. */
export function detectRetest(c: Candle[], levels: Level[], atr: number, volAvg: number[]): PaSignal | null {
  const n = c.length;
  if (n < 30 || !(atr > 0)) return null;
  const last = c[n - 1];
  for (const l of levels.filter((x) => x.touches >= 2)) {
    for (let b = n - 12; b <= n - 3; b++) {
      if (b < 1) continue;
      const brk = c[b], prev = c[b - 1], avg = volAvg[b] || 0;
      const strongVol = avg > 0 && brk.volume >= 1.5 * avg;
      const after = c.slice(b + 1, n);
      if (!after.length) continue;
      if (strongVol && prev.close <= l.price && brk.close > l.price) {
        if (after.some((x) => x.close < l.price - 0.2 * atr)) {
          return { kind: "failed-retest", side: "SHORT", level: l.price, stopAnchor: Math.max(...c.slice(b, n).map((x) => x.high)), note: `Breakout above ${fmt(l.price)} failed: price closed back below it after the break. A false breakout often runs the other way.` };
        }
        const touched = Math.min(...after.map((x) => x.low)) <= l.price + 0.35 * atr;
        if (touched && last.close > l.price) return { kind: "retest", side: "LONG", level: l.price, stopAnchor: l.price, note: `Breakout and retest: closed above ${fmt(l.price)} on ${(brk.volume / avg).toFixed(1)}x volume ${n - 1 - b} candles ago, came back to it and held.` };
      }
      if (strongVol && prev.close >= l.price && brk.close < l.price) {
        if (after.some((x) => x.close > l.price + 0.2 * atr)) {
          return { kind: "failed-retest", side: "LONG", level: l.price, stopAnchor: Math.min(...c.slice(b, n).map((x) => x.low)), note: `Breakdown below ${fmt(l.price)} failed: price closed back above it after the break. A false breakdown often runs the other way.` };
        }
        const touched = Math.max(...after.map((x) => x.high)) >= l.price - 0.35 * atr;
        if (touched && last.close < l.price) return { kind: "retest", side: "SHORT", level: l.price, stopAnchor: l.price, note: `Breakdown and retest: closed below ${fmt(l.price)} on ${(brk.volume / avg).toFixed(1)}x volume ${n - 1 - b} candles ago, came back to it and was rejected.` };
      }
    }
  }
  return null;
}

export interface RangeInfo { support: number; resistance: number; position: number; zone: "bottom" | "middle" | "top" }

/** The range a trendless chart sits in (nearest tested support and resistance, at least 3 ATR apart). */
export function rangeOf(price: number, levels: Level[], atr: number): RangeInfo | null {
  const sup = levels.filter((l) => l.kind === "support" && l.price < price).sort((a, b) => b.price - a.price)[0];
  const res = levels.filter((l) => l.kind === "resistance" && l.price > price).sort((a, b) => a.price - b.price)[0];
  if (!sup || !res || res.price - sup.price < 3 * atr) return null;
  const position = (price - sup.price) / (res.price - sup.price);
  return { support: sup.price, resistance: res.price, position, zone: position <= 0.25 ? "bottom" : position >= 0.75 ? "top" : "middle" };
}

/** Range edge entry: bottom quarter on a green close (long), top quarter on a red close (short). */
export function detectRangeEdge(c: Candle[], range: RangeInfo | null): PaSignal | null {
  if (!range) return null;
  const last = c[c.length - 1];
  if (range.zone === "bottom" && last.close > last.open) return { kind: "range-edge", side: "LONG", level: range.support, stopAnchor: Math.min(range.support, last.low), note: `Range trade: price is in the bottom quarter of the ${fmt(range.support)} to ${fmt(range.resistance)} range and closed green. Fade the edge, target the other side.` };
  if (range.zone === "top" && last.close < last.open) return { kind: "range-edge", side: "SHORT", level: range.resistance, stopAnchor: Math.max(range.resistance, last.high), note: `Range trade: price is in the top quarter of the ${fmt(range.support)} to ${fmt(range.resistance)} range and closed red. Fade the edge, target the other side.` };
  return null;
}

/** Did the latest close break the last swing against the trend? (the trigger a labeled reversal needs). */
export function closedPastSwing(c: Candle[], pivots: Pivot[], side: "LONG" | "SHORT"): number | null {
  const n = c.length;
  const last = c[n - 1].close;
  const sw = [...pivots].reverse().find((p) => p.index <= n - 3 && p.kind === (side === "LONG" ? "high" : "low"));
  if (!sw) return null;
  return side === "LONG" ? (last > sw.price ? sw.price : null) : last < sw.price ? sw.price : null;
}

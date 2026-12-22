// Walk-forward backtest of the engine on one timeframe: at every `step` candles, analyze the
// history up to that point, take the setup if it is tradeable, and resolve it against the
// following candles (first touch of TP1/TP2/TP3 or SL1; expiry after `maxHold` candles).
// Stage 61: a fill is the first price inside the entry zone the market offered (not the middle of the zone), and every
// trade pays FEE_PCT for the round trip, so the results read like a real account and not better.

import type { Candle, Timeframe } from "@/lib/types";
import { analyzeTimeframe, currentGates, type GateOptions } from "./analysis";
import { btcDaily, btcDial } from "./btc-dial";
import { sma } from "./indicators";
import { resample } from "./resample";
import { fillPrice } from "../ledger";

/** Trading cost of one round trip (in and out), in percent of the position: about 0.1% a side, a low-fee exchange. */
export const FEE_PCT = 0.2;

const TF_MS: Record<string, number> = { "1m": 60e3, "5m": 300e3, "15m": 900e3, "30m": 1800e3, "1h": 3600e3, "2h": 7200e3, "4h": 14400e3, "12h": 43200e3, "1d": 86400e3, "1w": 604800e3 };
const NEXT_TF: Record<string, Timeframe> = { "15m": "1h", "30m": "4h", "1h": "4h", "4h": "1d", "1d": "1w" };

export interface BacktestTrade {
  time: number; side: "LONG" | "SHORT"; kind: string; entry: number; sl1: number; tp1: number; tp2: number; tp3: number;
  outcome: "tp1" | "tp2" | "tp3" | "sl" | "expired" | "no_fill"; r: number; bars: number; mfePct: number; maePct: number;
  /** Stage 60: BTC's daily structure when the signal fired (only when BTC candles were given). */
  btc?: "up" | "down" | "sideways";
}
export interface BacktestResult {
  timeframe: Timeframe; candles: number; signals: number; filled: number; wins: number; losses: number; expired: number;
  winRate: number | null; avgR: number | null; expectancyR: number | null; profitFactor: number | null; maxDrawdownR: number;
  equity: { time: number; r: number }[]; trades: BacktestTrade[]; byKind: Record<string, { n: number; winRate: number | null; avgR: number | null }>;
  /** Stage 59: the same stats split by direction (every filled trade, not only the last 60). */
  bySide: Record<"LONG" | "SHORT", { n: number; winRate: number | null; avgR: number | null }>;
  /** Stage 60: long and short results split by BTC's daily structure at the time (when BTC candles were given). */
  byBtc?: Record<string, { n: number; winRate: number | null; avgR: number | null }>;
  /** Stage 61: the newest part of the chart (trades from `splitAt` on), so a rule can be checked on data apart from the rest. */
  recent?: { filled: number; wins: number; losses: number; expired: number; expectancyR: number | null };
  /** Signals the BTC rule held back. */
  btcSkipped?: number;
  note: string;
}

export interface BacktestOpts {
  step?: number; minHistory?: number; maxHold?: number; entryWindow?: number; partial?: boolean; gates?: GateOptions; onlyConfirmed?: boolean; htfFilter?: boolean;
  /** Stage 60: BTC daily candles, so the BTC rule (block, dial or off, from the gates) applies at each signal's time. */
  btc?: Candle[];
  /** Stage 61: unix seconds; trades from here on are also counted apart (result.recent). */
  splitAt?: number;
  /** The coin, so BTC itself is never held back by the BTC rule. */
  symbol?: string;
}

/** Stage 60: the BTC verdict at time t (seconds), from BTC daily candles that had closed by then. */
export function btcAt(btc: Candle[], t: number, coin: Candle[], i: number, side: "LONG" | "SHORT", mode: "block" | "dial" | "off", isBtc: boolean): { ok: boolean; bandBoost: number; structure: "up" | "down" | "sideways" } {
  const closed = btc.filter((c) => c.time + 86_400 <= t);
  const d = btcDaily(closed);
  if (mode === "off" || isBtc || closed.length < 60) return { ok: true, bandBoost: 0, structure: d.structure };
  // The coin's move over the last 30 days against BTC's (shorter charts use what they have, at least 7 days).
  const span = Math.min(30 * 86_400, t - coin[0].time);
  let rs30: number | null = null;
  if (span >= 7 * 86_400) {
    const from = coin.slice(0, i + 1).findLast((c) => c.time <= t - span) ?? coin[0];
    const b0 = closed.findLast((c) => c.time <= t - span), b1 = closed[closed.length - 1];
    if (b0 && b1) rs30 = ((coin[i].close / from.close) - 1) * 100 - ((b1.close / b0.close) - 1) * 100;
  }
  if (mode === "dial") { const v = btcDial({ structure: d.structure, shock: d.shock }, false, side, rs30); return { ok: v.ok, bandBoost: v.bandBoost ?? 0, structure: d.structure }; }
  // Block (the old rule, approximated: history has no breadth): BTC below its 200-day with the 50 under it blocks alt
  // longs; BTC above with the 50 over it blocks shorts on coins outperforming BTC.
  const closes = closed.map((c) => c.close), n = closes.length;
  const s200 = n >= 200 ? sma(closes, 200)[n - 1] : null, s50 = n >= 50 ? sma(closes, 50)[n - 1] : null;
  if (s200 == null || s50 == null) return { ok: true, bandBoost: 0, structure: d.structure };
  const p = closes[n - 1];
  const down = p < s200 && s50 < s200, up = p > s200 && s50 > s200;
  const ok = side === "LONG" ? !down : !(up && (rs30 ?? 0) > 0);
  return { ok, bandBoost: 0, structure: d.structure };
}

export function backtest(tf: Timeframe, candles: Candle[], opts: BacktestOpts = {}): BacktestResult {
  const htfTf = NEXT_TF[tf];
  const htfOk = (i: number, side: "LONG" | "SHORT") => {
    if (!opts.htfFilter || !htfTf || !TF_MS[htfTf]) return true;
    const h = analyzeTimeframe(htfTf, resample(candles.slice(0, i + 1), TF_MS[htfTf]));
    if (!h) return true;
    return !(side === "LONG" ? h.trend.direction === "down" || h.score <= -15 : h.trend.direction === "up" || h.score >= 15);
  };
  const step = opts.step ?? Math.max(3, Math.round(candles.length / 90));
  const minHistory = opts.minHistory ?? 120;
  const maxHold = opts.maxHold ?? 60;
  const entryWindow = opts.entryWindow ?? 8;
  const trades: BacktestTrade[] = [];
  let lastExitIdx = -1;
  // The trend plan has no BTC rule (see regimeAllows).
  const gatesNow = { ...currentGates(), ...(opts.gates ?? {}) };
  const mode = gatesNow.plan === "trend" ? "off" : gatesNow.btcMode;
  const band = { ...currentGates(), ...(opts.gates ?? {}) }.band;
  const isBtc = (opts.symbol ?? "").toUpperCase() === "BTC";
  let btcSkipped = 0;
  for (let i = minHistory; i < candles.length - 2; i += step) {
    if (i <= lastExitIdx) continue; // one position at a time
    const a = analyzeTimeframe(tf, candles.slice(0, i + 1), opts.gates);
    const s = a?.setup;
    if (!s || s.kind === "watch") continue;
    if (opts.onlyConfirmed && s.kind !== "confirmed") continue;
    if (!htfOk(i, s.side)) continue;
    let btcTag: BacktestTrade["btc"];
    if (opts.btc?.length) {
      const v = btcAt(opts.btc, candles[i].time, candles, i, s.side, mode, isBtc);
      btcTag = v.structure;
      if (!v.ok || (v.bandBoost && s.kind === "confirmed" && Math.abs(a!.score) < band + v.bandBoost)) { btcSkipped++; continue; }
    }
    const dir = s.side === "LONG" ? 1 : -1;
    // fill: entry zone touched within the window
    let fillIdx = -1;
    for (let k = i + 1; k < Math.min(candles.length, i + 1 + entryWindow); k++) {
      const c = candles[k];
      if (c.low <= s.entry.high && c.high >= s.entry.low) { fillIdx = k; break; }
    }
    const tp = s.takeProfits.map((t) => t.price);
    const sl = s.stopLosses[0].price;
    const base: Omit<BacktestTrade, "outcome" | "r" | "bars" | "mfePct" | "maePct"> = { time: candles[i].time, side: s.side, kind: s.kind, entry: s.entry.mid, sl1: sl, tp1: tp[0], tp2: tp[1], tp3: tp[2], ...(btcTag ? { btc: btcTag } : {}) };
    if (fillIdx < 0) { trades.push({ ...base, outcome: "no_fill", r: 0, bars: 0, mfePct: 0, maePct: 0 }); continue; }
    const px = fillPrice({ side: s.side, entry_low: s.entry.low, entry_high: s.entry.high }, candles[fillIdx].open);
    base.entry = px;
    const risk = Math.abs(px - sl), fee = (FEE_PCT / 100) * (px / Math.max(risk, 1e-12));
    let mfe = 0, mae = 0, outcome: BacktestTrade["outcome"] = "expired", r = 0, exitIdx = Math.min(candles.length - 1, fillIdx + maxHold);
    let reached = 0; // highest TP reached
    for (let k = fillIdx; k <= Math.min(candles.length - 1, fillIdx + maxHold); k++) {
      const c = candles[k];
      mfe = Math.max(mfe, (dir === 1 ? c.high - px : px - c.low) / px);
      mae = Math.max(mae, (dir === 1 ? px - c.low : c.high - px) / px);
      const stopHit = dir === 1 ? c.low <= sl : c.high >= sl;
      const hit = (lvl: number) => (dir === 1 ? c.high >= lvl : c.low <= lvl);
      if (stopHit && reached === 0) { outcome = "sl"; r = -1; exitIdx = k; break; }
      if (stopHit && reached > 0) { outcome = (`tp${reached}`) as BacktestTrade["outcome"]; r = partialR(tp, px, risk, reached, 0); exitIdx = k; break; } // stopped at break-even after TP1+
      if (hit(tp[2])) { outcome = "tp3"; r = partialR(tp, px, risk, 3, 3); exitIdx = k; break; }
      if (hit(tp[1])) reached = Math.max(reached, 2);
      else if (hit(tp[0])) reached = Math.max(reached, 1);
    }
    if (outcome === "expired") {
      const last = candles[exitIdx].close;
      r = reached > 0 ? partialR(tp, px, risk, reached, 0, last) : ((last - px) * dir) / risk;
    }
    lastExitIdx = exitIdx;
    trades.push({ ...base, outcome, r: round2(r - fee), bars: exitIdx - fillIdx, mfePct: round2(mfe * 100), maePct: round2(mae * 100) });
  }
  const filled = trades.filter((t) => t.outcome !== "no_fill");
  const wins = filled.filter((t) => t.r > 0).length;
  const losses = filled.filter((t) => t.r < 0).length;
  const expired = filled.filter((t) => t.outcome === "expired").length;
  const sumR = filled.reduce((s, t) => s + t.r, 0);
  const grossWin = filled.filter((t) => t.r > 0).reduce((s, t) => s + t.r, 0);
  const grossLoss = -filled.filter((t) => t.r < 0).reduce((s, t) => s + t.r, 0);
  let eq = 0, peak = 0, dd = 0;
  const equity = filled.map((t) => { eq += t.r; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); return { time: t.time, r: round2(eq) }; });
  const byKind: BacktestResult["byKind"] = {};
  for (const k of ["confirmed", "speculative"]) { const ts = filled.filter((t) => t.kind === k); byKind[k] = { n: ts.length, winRate: ts.length ? Math.round((ts.filter((t) => t.r > 0).length / ts.length) * 100) : null, avgR: ts.length ? round2(ts.reduce((s, t) => s + t.r, 0) / ts.length) : null }; }
  const sideStats = (side: "LONG" | "SHORT") => { const ts = filled.filter((t) => t.side === side); return { n: ts.length, winRate: ts.length ? Math.round((ts.filter((t) => t.r > 0).length / ts.length) * 100) : null, avgR: ts.length ? round2(ts.reduce((s, t) => s + t.r, 0) / ts.length) : null }; };
  const bySide = { LONG: sideStats("LONG"), SHORT: sideStats("SHORT") };
  let byBtc: BacktestResult["byBtc"];
  if (opts.btc?.length) {
    byBtc = {};
    for (const side of ["LONG", "SHORT"] as const) for (const b of ["up", "down", "sideways"] as const) {
      const ts = filled.filter((t) => t.side === side && t.btc === b);
      byBtc[`${side}|${b}`] = { n: ts.length, winRate: ts.length ? Math.round((ts.filter((t) => t.r > 0).length / ts.length) * 100) : null, avgR: ts.length ? round2(ts.reduce((s, t) => s + t.r, 0) / ts.length) : null };
    }
  }
  const newer = opts.splitAt != null ? filled.filter((t) => t.time >= opts.splitAt!) : null;
  const recent = newer ? { filled: newer.length, wins: newer.filter((t) => t.r > 0).length, losses: newer.filter((t) => t.r < 0).length, expired: newer.filter((t) => t.outcome === "expired").length, expectancyR: newer.length ? round2(newer.reduce((x, t) => x + t.r, 0) / newer.length) : null } : undefined;
  return {
    ...(recent ? { recent } : {}),
    bySide, ...(byBtc ? { byBtc, btcSkipped } : {}),
    timeframe: tf, candles: candles.length, signals: trades.length, filled: filled.length, wins, losses, expired,
    winRate: filled.length ? Math.round((wins / filled.length) * 100) : null, avgR: filled.length ? round2(sumR / filled.length) : null,
    expectancyR: filled.length ? round2(sumR / filled.length) : null, profitFactor: grossLoss > 0 ? round2(grossWin / grossLoss) : grossWin > 0 ? 99 : null, maxDrawdownR: round2(dd),
    equity, trades: trades.slice(-60), byKind,
    note: `Walk-forward over ${candles.length} candles, one position at a time, entry at zone touch within ${entryWindow} bars, exits at TP/SL first touch (30/30/40 split, stop to break-even after TP1), expiry after ${maxHold} bars. Includes ${FEE_PCT}% round-trip fees and fills at the first price in the zone; no slippage. Past results, not a forecast.`,
  };
}

/** 30% at TP1, 30% at TP2, 40% at TP3; remainder closed at `exit` (break-even if stopped after TP1). */
function partialR(tp: number[], entry: number, risk: number, reached: number, closedAt: number, exitPrice?: number): number {
  const rOf = (p: number) => Math.abs(p - entry) / risk;
  const parts = [0.3, 0.3, 0.4];
  let r = 0;
  for (let k = 0; k < reached; k++) r += parts[k] * rOf(tp[k]);
  const rem = parts.slice(reached).reduce((a, b) => a + b, 0);
  if (closedAt === 3) return r;
  const exitR = exitPrice != null ? (Math.abs(exitPrice - entry) / risk) * Math.sign((exitPrice - entry) * (tp[0] > entry ? 1 : -1)) : 0;
  return r + rem * exitR;
}
const round2 = (v: number) => Math.round(v * 100) / 100;

/** Compact record of the engine on this chart for the category gates (last ~300 candles, walk-forward). */
export function engineRecord(tf: Timeframe, candles: Candle[]): { n: number; winRate: number | null; expectancyR: number | null; sides: BacktestResult["bySide"] } | null {
  if (candles.length < 160) return null;
  // Under the trend plan only Confirmed trades count (they need 200 candles of history), on every candle.
  const trend = currentGates().plan === "trend";
  const r = backtest(tf, candles, trend ? { step: 1, minHistory: 200, maxHold: 30, onlyConfirmed: true } : { step: 5, minHistory: 120, maxHold: 40 });
  const filled = r.trades.filter((t) => t.outcome !== "no_fill");
  return { n: filled.length, winRate: r.winRate, expectancyR: r.expectancyR, sides: r.bySide };
}

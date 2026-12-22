// Per-timeframe analysis: turns raw candles into a scored, explained outlook
// plus a concrete LONG/SHORT setup (entry / TP1-3 / SL1-2 / R:R / invalidation).
//
// Every number in a setup is derived from the chart (ATR, swing levels, S/R),
// never invented. Targets are ALWAYS computed from the chart structure; when the engine
// does not rate the situation a trade yet, `setup.kind` is "watch" and `setup.quality.issues`
// lists why. `setup` is only null when there are not enough candles.

import type { Candle, Timeframe } from "@/lib/types";
import { atr, bollinger, ema, fibonacci, last, macd, normalizedSlope, rsi, sma, volumeProfile, vwap } from "./indicators";
import { findPivots, supportResistance, trendlines, type Level, type Trendline } from "./levels";
import { detectPatterns, fmt, type Pattern } from "./patterns";
import { closedPastSwing, detectDeviation, detectRangeEdge, detectRetest, detectSweep, rangeOf, PA_LABEL, type PaSignal, type RangeInfo } from "./price-action";
import type { Pivot } from "./levels";

export type Outlook = "strongly bullish" | "bullish" | "neutral" | "bearish" | "strongly bearish";
export type TradeStyle = "scalp" | "day trade" | "swing" | "position";

export interface Reason {
  text: string;
  weight: number; // signed contribution to score
  group: "trend" | "momentum" | "volume" | "volatility" | "structure" | "pattern";
}

export interface LeverageAdvice {
  recommended: number; // x
  conservative: number;
  aggressive: number;
  maxSafe: number; // liquidation stays >= 2.5x SL1 distance and >= 1.5x SL2 distance
  liquidationPctAtRecommended: number; // % adverse move that liquidates at the recommended leverage
  stopDistancePct: number; // entry -> SL1
  rationale: string[];
}

/**
 * Leverage from risk geometry. Liquidation distance for isolated-margin perps is roughly 100%/leverage
 * (ignoring maintenance margin, so we keep a 2.5x cushion over SL1 and 1.5x over SL2). Setup quality and
 * volatility then cap the number. 1x means spot or no leverage.
 */
export function adviseLeverage(i: { entry: number; sl1: number; sl2: number; kind: "confirmed" | "speculative" | "watch"; atrPct: number; regime: string; tf: Timeframe; confidence: number }): LeverageAdvice {
  const d1 = Math.abs(i.entry - i.sl1) / i.entry * 100;
  const d2 = Math.abs(i.entry - i.sl2) / i.entry * 100;
  const rationale: string[] = [];
  const maxSafe = Math.max(1, Math.floor(Math.min(100 / (2.5 * Math.max(d1, 0.05)), 100 / (1.5 * Math.max(d2, 0.05)), 50)));
  rationale.push(`SL1 is ${d1.toFixed(2)}% from entry and SL2 ${d2.toFixed(2)}%; keeping liquidation at least 2.5x past SL1 and 1.5x past SL2 allows at most ${maxSafe}x.`);
  let cap = i.kind === "confirmed" ? 10 : i.kind === "speculative" ? 5 : 1;
  rationale.push(i.kind === "confirmed" ? "Confirmed setup: quality cap 10x." : i.kind === "speculative" ? "Speculative setup: quality cap 5x." : "Watch only: no leverage until the setup qualifies (1x / spot).");
  if (i.regime === "expanded") { cap = Math.max(1, Math.floor(cap / 2)); rationale.push("Volatility is expanded: cap halved."); }
  if (i.atrPct > 0.08) { cap = Math.min(cap, 2); rationale.push(`ATR is ${(i.atrPct * 100).toFixed(1)}% per candle: cap 2x.`); }
  else if (i.atrPct > 0.04) { cap = Math.min(cap, 3); rationale.push(`ATR is ${(i.atrPct * 100).toFixed(1)}% per candle: cap 3x.`); }
  if (i.tf === "1m" || i.tf === "5m") { cap = Math.min(cap, 5); rationale.push("Scalp timeframe: cap 5x (stops are tight; slippage matters more than leverage)."); }
  // Stage 49: short timeframes have stops about one candle away, so a normal wick decides the trade. Less leverage there.
  else if (i.tf === "15m" || i.tf === "30m" || i.tf === "1h") { cap = Math.min(cap, 5); rationale.push("1h and shorter: cap 5x (the stop is close and a single wick can reach it)."); }
  if (i.confidence < 45) { cap = Math.min(cap, 2); rationale.push(`Confidence ${i.confidence}%: cap 2x.`); }
  const recommended = Math.max(1, Math.min(maxSafe, cap));
  const conservative = Math.max(1, Math.floor(recommended / 2));
  const aggressive = Math.max(recommended, Math.min(maxSafe, recommended * 2));
  return { recommended, conservative, aggressive, maxSafe, liquidationPctAtRecommended: round2(100 / recommended), stopDistancePct: round2(d1), rationale };
}

export interface Setup {
  side: "LONG" | "SHORT";
  /**
   * confirmed   strong score + a confirmed pattern or level break
   * speculative directional bias without a confirmed trigger
   * watch       targets are computed from structure but the engine does NOT rate this a trade yet
   *             (neutral score, poor reward:risk, or extreme volatility); `quality` says why
   */
  kind: "confirmed" | "speculative" | "watch";
  /** issues: why it is only "watch". confirmGaps: which confirmation gates a tradeable setup still fails (why it is speculative, not confirmed). */
  quality: { tradeable: boolean; issues: string[]; confirmGaps: string[] };
  entry: { low: number; high: number; mid: number; type: "pullback" | "breakout" | "market" };
  takeProfits: { label: string; price: number; basis: string; rr: number; reliable: boolean }[];
  stopLosses: { label: string; price: number; basis: string; pctFromEntry: number; reliable: boolean }[];
  riskRewardTp2: number;
  leverage: LeverageAdvice;
  confidence: number; // 0-100
  style: TradeStyle;
  holdingPeriod: string;
  holdingReason: string;
  invalidation: string[];
  reasons: string[];
  exitEarlyIf: string[];
  takeProfitWhen: string[];
}

export interface TimeframeAnalysis {
  timeframe: Timeframe;
  candles: number;
  price: number;
  outlook: Outlook;
  score: number; // -100 .. +100
  opportunityScore: number; // 0..100
  trend: { direction: "up" | "down" | "sideways"; strength: number; ema20: number; ema50: number; sma200: number | null };
  momentum: { rsi: number; macdHist: number; macdCross: "bullish" | "bearish" | null; roc: number };
  volume: { last: number; avg20: number; ratio: number; trend: "rising" | "falling" | "flat"; note: string };
  volatility: { atr: number; atrPct: number; bbWidth: number; regime: "squeeze" | "normal" | "expanded"; note: string };
  levels: Level[];
  trendlines: Trendline[];
  fib: { ratio: number; price: number }[];
  volumePoc: number | null;
  vwap: number | null;
  patterns: { all: Pattern[]; confirmed: Pattern[]; completed: Pattern[]; forming: Pattern[]; failed: Pattern[]; invalidated: Pattern[] };
  breakout: { type: "breakout" | "breakdown" | null; level: number | null; note: string };
  reasons: Reason[];
  scenarios: { bullish: string; bearish: string };
  setup: Setup | null;
  setupReason: string;
  weakeningMomentum: string[];
  reversalSigns: string[];
}

/** Candle counts per timeframe considered "enough" for robust analysis. */
const MIN_CANDLES = 60;

/** Confirmation gate thresholds. Defaults are the production rules; the Engine Lab varies them. */
export interface GateOptions {
  band?: number; volMin?: number; stretchMax?: number; tp1Min?: number; tp2Min?: number;
  /** Smallest distance from the far edge of the entry zone to SL1, in ATRs (one ATR = one average candle). */
  slMinAtr?: number;
  /** How far past a support or resistance level a structural stop sits, in ATRs. */
  slBufAtr?: number;
  // Stage 60: rule switches. Each one is backtested by the Engine Lab against the live rules before it is adopted.
  /** Fewer inputs: trend from the 50 EMA (side and slope) only; no 20 EMA stack, VWAP or 200 SMA vote; single-candle patterns count only at a key level. */
  lean?: boolean;
  /** No conflicting votes: a setup against the chart's own trend needs a close past the last swing and a score 10 points beyond the band. */
  withTrend?: boolean;
  /** Failed breakouts and liquidity sweeps count as triggers (trade back into the range, stop beyond the wick). */
  deviation?: boolean;
  /** Breakout and retest: a fresh break alone no longer triggers; the retest that holds does (a failed retest arms the other side). */
  retest?: boolean;
  /** Range mode: on a trendless chart, fade the range edges and skip the middle half. */
  rangeMode?: boolean;
  /** BTC's role: "block" (old: BTC downtrend blocks alt longs), "dial" (BTC raises the bar instead), "off". */
  btcMode?: "block" | "dial" | "off";
  /**
   * Stage 61: which rule book makes a Confirmed Trade.
   *   "trend"    the trend plan: 4h and 1d only, right side of the 200 SMA, price at least `trendStretch` ATR from the
   *              20 EMA in the trade's direction, entry near price, stop 2.5 ATR, targets 2 / 3.5 / 6 ATR.
   *   "classic"  the rules up to stage 60 (break or pattern trigger, level-based stop about 1.3 ATR away).
   */
  plan?: "trend" | "classic";
  /** Trend plan: how far price must have moved from the 20 EMA, in ATRs, in the trade's direction. */
  trendStretch?: number;
}
/** Stage 61: the trend plan's distances, in ATRs, and the timeframes it trades. Measured on five years of real candles (docs/SETUP.md, section 64). */
export const TREND_PLAN = { stop: 2.5, stop2: 3.5, tp: [2, 3.5, 6], zone: 0.25, tfs: ["4h", "1d"] as string[] } as const;
// Stage 49: the stop distances are now settings, so the Engine Lab can test wider stops on real data before the
// live rules change. The defaults are the values the engine has always used, so live signals are unchanged.
export const DEFAULT_GATES: Required<GateOptions> = { band: 35, volMin: 0.8, stretchMax: 2.5, tp1Min: 1, tp2Min: 1.5, slMinAtr: 0.8, slBufAtr: 0.3, lean: false, withTrend: false, deviation: false, retest: false, rangeMode: false, btcMode: "block", plan: "trend", trendStretch: 2 };

/** Runtime overrides adopted from the Engine Lab (loaded from engine_config by src/lib/engine-config.ts). */
let runtimeGates: Partial<GateOptions> = {};
export function setRuntimeGates(g: Partial<GateOptions>) { runtimeGates = { ...g }; }
export function currentGates(): Required<GateOptions> { return { ...DEFAULT_GATES, ...runtimeGates }; }

export function analyzeTimeframe(tf: Timeframe, candles: Candle[], gates?: GateOptions): TimeframeAnalysis | null {
  if (candles.length < MIN_CANDLES) return null;
  const g: Required<GateOptions> = { ...currentGates(), ...(gates ?? {}) };
  const closes = candles.map((c) => c.close);
  const vols = candles.map((c) => c.volume);
  const price = last(closes);

  const e20 = ema(closes, 20);
  const e50 = ema(closes, 50);
  const s200 = candles.length >= 200 ? sma(closes, 200) : null;
  const r = rsi(closes, 14);
  const m = macd(closes);
  const bb = bollinger(closes, 20, 2);
  const a = atr(candles, 14);
  const vw = vwap(candles, 50);
  const v20 = sma(vols, 20);

  const reasons: Reason[] = [];
  const add = (group: Reason["group"], text: string, weight: number) => reasons.push({ group, text, weight });

  /* ---- trend ---- */
  const ema20 = last(e20);
  const ema50 = last(e50);
  const sma200 = s200 ? last(s200) : null;
  const slope50 = normalizedSlope(e50, 10);
  let dir: "up" | "down" | "sideways" = "sideways";
  if (g.lean) {
    // Stage 60 lean mode: one moving average decides the trend (price on its side of the 50 EMA, and the 50 EMA sloping).
    if (price > ema50 && slope50 > 0.0005) dir = "up";
    else if (price < ema50 && slope50 < -0.0005) dir = "down";
  } else if (price > ema20 && ema20 > ema50 && slope50 > 0.0005) dir = "up";
  else if (price < ema20 && ema20 < ema50 && slope50 < -0.0005) dir = "down";
  const strength = g.lean ? Math.min(1, Math.abs(price - ema50) / ema50 / 0.05 + Math.abs(slope50) * 100) : Math.min(1, Math.abs(ema20 - ema50) / ema50 / 0.05 + Math.abs(slope50) * 100);
  if (g.lean) {
    if (dir === "up") add("trend", `Price above the 50 EMA (${fmt(ema50)}) and the 50 EMA is rising - uptrend.`, 20 + 15 * strength);
    else if (dir === "down") add("trend", `Price below the 50 EMA (${fmt(ema50)}) and the 50 EMA is falling - downtrend.`, -(20 + 15 * strength));
    else add("trend", `The 50 EMA (${fmt(ema50)}) is flat or price is on the wrong side of it - no clear trend on this timeframe.`, 0);
  } else if (dir === "up") add("trend", `Price above the 20 EMA (${fmt(ema20)}) which is above the 50 EMA (${fmt(ema50)}), and the 50 EMA is rising - bullish alignment.`, 20 + 15 * strength);
  else if (dir === "down") add("trend", `Price below the 20 EMA (${fmt(ema20)}) which is below the 50 EMA (${fmt(ema50)}), and the 50 EMA is falling - bearish alignment.`, -(20 + 15 * strength));
  else add("trend", `EMAs are intertwined (20: ${fmt(ema20)}, 50: ${fmt(ema50)}) - no clear trend on this timeframe.`, 0);
  if (sma200 != null && !g.lean) {
    if (price > sma200) add("trend", `Price is above the 200 SMA (${fmt(sma200)}) - long-term bias is up.`, 10);
    else add("trend", `Price is below the 200 SMA (${fmt(sma200)}) - long-term bias is down.`, -10);
  }

  /* ---- momentum ---- */
  const rsiNow = last(r);
  const rsiPrev = r[r.length - 2];
  const hist = last(m.hist);
  const histPrev = m.hist[m.hist.length - 2];
  const lineNow = last(m.line);
  const sigNow = last(m.signal);
  const linePrev = m.line[m.line.length - 2];
  const sigPrev = m.signal[m.signal.length - 2];
  let macdCross: "bullish" | "bearish" | null = null;
  // look back 3 bars for a cross
  for (let i = closes.length - 1; i >= closes.length - 3; i--) {
    const l0 = m.line[i], s0 = m.signal[i], l1 = m.line[i - 1], s1 = m.signal[i - 1];
    if (l1 <= s1 && l0 > s0) { macdCross = "bullish"; break; }
    if (l1 >= s1 && l0 < s0) { macdCross = "bearish"; break; }
  }
  void linePrev; void sigPrev;
  const roc = (price - closes[closes.length - 11]) / closes[closes.length - 11];
  if (rsiNow >= 70) add("momentum", `RSI ${rsiNow.toFixed(0)} is overbought - strong momentum but stretched; pullback risk rises.`, dir === "up" ? -4 : -10);
  else if (rsiNow <= 30) add("momentum", `RSI ${rsiNow.toFixed(0)} is oversold - selling is stretched; bounce risk rises.`, dir === "down" ? 4 : 10);
  else if (rsiNow > 55) add("momentum", `RSI ${rsiNow.toFixed(0)} sits in bullish territory.`, 8);
  else if (rsiNow < 45) add("momentum", `RSI ${rsiNow.toFixed(0)} sits in bearish territory.`, -8);
  else add("momentum", `RSI ${rsiNow.toFixed(0)} is neutral.`, 0);
  if (macdCross === "bullish") add("momentum", "MACD line crossed above its signal within the last 3 candles.", 12);
  else if (macdCross === "bearish") add("momentum", "MACD line crossed below its signal within the last 3 candles.", -12);
  else if (hist > 0 && hist > histPrev) add("momentum", "MACD histogram is positive and expanding - momentum building.", 8);
  else if (hist > 0 && hist < histPrev) add("momentum", "MACD histogram is positive but shrinking - bullish momentum fading.", 2);
  else if (hist < 0 && hist < histPrev) add("momentum", "MACD histogram is negative and expanding - downside momentum building.", -8);
  else if (hist < 0 && hist > histPrev) add("momentum", "MACD histogram is negative but shrinking - selling pressure easing.", -2);
  void lineNow; void sigNow;

  /* ---- volume ---- */
  const volLast = last(vols);
  const volAvg = last(v20) || 1;
  const volRatio = volLast / volAvg;
  const volSlope = normalizedSlope(v20, 10);
  const volTrend: "rising" | "falling" | "flat" = volSlope > 0.01 ? "rising" : volSlope < -0.01 ? "falling" : "flat";
  const lastCandleUp = candles[candles.length - 1].close >= candles[candles.length - 1].open;
  let volNote = `Last candle volume is ${volRatio.toFixed(1)}× the 20-period average.`;
  if (volRatio >= 2) {
    volNote = `Unusual volume: ${volRatio.toFixed(1)}× average on a ${lastCandleUp ? "green" : "red"} candle.`;
    add("volume", volNote, lastCandleUp ? 10 : -10);
  } else if (volTrend === "rising" && dir === "up") add("volume", "Volume is rising with the uptrend - participation confirms the move.", 6);
  else if (volTrend === "rising" && dir === "down") add("volume", "Volume is rising with the downtrend - distribution confirms the move.", -6);
  else if (volTrend === "falling" && dir !== "sideways") add("volume", `Volume is fading while the trend is ${dir} - move is losing participation.`, dir === "up" ? -4 : 4);

  /* ---- volatility ---- */
  const atrNow = last(a);
  const atrPct = atrNow / price;
  const bbw = last(bb.width);
  const bbwHist = bb.width.slice(-100).filter(Number.isFinite);
  const bbwRank = bbwHist.length ? bbwHist.filter((x) => x < bbw).length / bbwHist.length : 0.5;
  const regime: "squeeze" | "normal" | "expanded" = bbwRank < 0.15 ? "squeeze" : bbwRank > 0.85 ? "expanded" : "normal";
  let volaNote = `ATR ${fmt(atrNow)} (${(atrPct * 100).toFixed(2)}% of price).`;
  if (regime === "squeeze") { volaNote += " Bollinger squeeze - volatility is compressed; an expansion move often follows."; add("volatility", "Bollinger Band squeeze: volatility compressed to the bottom 15% of its recent range - breakout watch.", 0); }
  if (regime === "expanded") { volaNote += " Bands are at their widest - moves are extended."; }

  /* ---- levels, trendlines, fib, vp ---- */
  const pivots = findPivots(candles, 3, 3);
  const levels = supportResistance(candles, pivots, atrPct * 0.8 + 0.002, 5);
  const tls = trendlines(candles, pivots);
  const recent = candles.slice(-120);
  const swingHigh = Math.max(...recent.map((c) => c.high));
  const swingLow = Math.min(...recent.map((c) => c.low));
  const fib = fibonacci(swingHigh, swingLow, dir === "down" ? "down" : "up");
  const vp = volumeProfile(recent, 24);
  const poc = vp.poc ? (vp.poc.priceLow + vp.poc.priceHigh) / 2 : null;
  const vwapNow = Number.isFinite(last(vw)) ? last(vw) : null;
  if (vwapNow != null && !g.lean) {
    if (price > vwapNow) add("trend", `Price is above rolling VWAP (${fmt(vwapNow)}) - buyers are in control on average.`, 4);
    else add("trend", `Price is below rolling VWAP (${fmt(vwapNow)}) - sellers are in control on average.`, -4);
  }

  /* ---- structure / breakout ---- */
  const nearestRes = levels.filter((l) => l.kind === "resistance").sort((x, y) => x.price - y.price)[0];
  const nearestSup = levels.filter((l) => l.kind === "support").sort((x, y) => y.price - x.price)[0];
  let breakout: TimeframeAnalysis["breakout"] = { type: null, level: null, note: "No breakout or breakdown of a tested level in the last 3 candles." };
  const prevRes = levels.filter((l) => l.kind === "support" && l.touches >= 2 && closes[closes.length - 4] < l.price); // was resistance 3 bars ago, now support
  const prevSup = levels.filter((l) => l.kind === "resistance" && l.touches >= 2 && closes[closes.length - 4] > l.price);
  if (prevRes.length) {
    const lv = prevRes.sort((x, y) => y.price - x.price)[0];
    breakout = { type: "breakout", level: lv.price, note: `Broke above a ${lv.touches}-touch level at ${fmt(lv.price)} within the last 3 candles${volRatio >= 1.5 ? " on elevated volume" : " on average volume (weaker)"}.` };
    add("structure", breakout.note, volRatio >= 1.5 ? 14 : 7);
  } else if (prevSup.length) {
    const lv = prevSup.sort((x, y) => x.price - y.price)[0];
    breakout = { type: "breakdown", level: lv.price, note: `Broke below a ${lv.touches}-touch level at ${fmt(lv.price)} within the last 3 candles${volRatio >= 1.5 ? " on elevated volume" : " on average volume (weaker)"}.` };
    add("structure", breakout.note, volRatio >= 1.5 ? -14 : -7);
  }
  if (nearestRes && (nearestRes.price - price) / price < atrPct * 0.7) add("structure", `Price is pressing into resistance at ${fmt(nearestRes.price)} (${nearestRes.touches} touches).`, -3);
  if (nearestSup && (price - nearestSup.price) / price < atrPct * 0.7) add("structure", `Price is sitting on support at ${fmt(nearestSup.price)} (${nearestSup.touches} touches).`, 3);

  /* ---- patterns ---- */
  // Lean mode: a single-candle pattern is noise on its own; it only counts within 0.7 ATR of a support or resistance.
  const atKeyLevel = (p: Pattern) => { const at = p.keyLevel ?? price; return levels.some((l) => Math.abs(l.price - at) <= atrNow * 0.7); };
  const pats = detectPatterns(candles).filter((p) => !g.lean || p.family !== "candlestick" || atKeyLevel(p));
  const confirmedP = pats.filter((p) => p.status === "confirmed");
  const completed = pats.filter((p) => p.status === "completed");
  const forming = pats.filter((p) => p.status === "forming");
  const failed = pats.filter((p) => p.status === "failed");
  const invalidated = pats.filter((p) => p.status === "invalidated");
  for (const p of confirmedP.slice(0, 3)) add("pattern", `${p.name} (confirmed, ${p.family}): ${p.description}`, (p.bias === "bullish" ? 1 : -1) * 14 * p.confidence);
  for (const p of completed.slice(0, 2)) add("pattern", `${p.name} (completed, target reached): ${p.description}`, (p.bias === "bullish" ? 1 : -1) * 6 * p.confidence);
  for (const p of forming.slice(0, 2)) add("pattern", `${p.name} (forming, unconfirmed): ${p.description}`, (p.bias === "bullish" ? 1 : -1) * 5 * p.confidence);
  for (const p of failed.slice(0, 1)) add("pattern", `${p.name} failed its breakout - a failed ${p.bias} pattern often resolves the other way.`, (p.bias === "bullish" ? -1 : 1) * 6 * p.confidence);

  /* ---- price action (stage 60, each behind its own switch) ---- */
  const range = g.rangeMode && dir === "sideways" ? rangeOf(price, levels, atrNow) : null;
  const pa: PaSignal | null =
    (g.deviation ? detectSweep(candles, pivots, atrNow) ?? detectDeviation(candles, levels, atrNow) : null)
    ?? (g.retest ? detectRetest(candles, levels, atrNow, v20) : null)
    ?? (range ? detectRangeEdge(candles, range) : null);
  if (pa) add("structure", `${PA_LABEL[pa.kind]}: ${pa.note}`, pa.side === "LONG" ? 8 : -8);

  /* ---- score ---- */
  const score = clamp(Math.round(reasons.reduce((s, x) => s + x.weight, 0)), -100, 100);
  const outlook: Outlook = score >= 45 ? "strongly bullish" : score >= 15 ? "bullish" : score <= -45 ? "strongly bearish" : score <= -15 ? "bearish" : "neutral";

  /* ---- weakening / reversal signs ---- */
  const weakening: string[] = [];
  const reversal: string[] = [];
  const rsiDiverBear = rsiNow < rsiPrev && price > closes[closes.length - 2] && rsiNow > 60;
  const rsiDiverBull = rsiNow > rsiPrev && price < closes[closes.length - 2] && rsiNow < 40;
  if (dir === "up" && hist < histPrev && hist > 0) weakening.push("MACD histogram contracting while price makes new highs.");
  if (dir === "up" && volTrend === "falling") weakening.push("Volume declining as the uptrend extends.");
  if (rsiDiverBear) weakening.push("RSI failing to follow price higher (possible bearish divergence).");
  if (dir === "down" && hist > histPrev && hist < 0) weakening.push("Downside MACD momentum contracting.");
  if (rsiDiverBull) reversal.push("RSI rising while price falls (possible bullish divergence).");
  if (rsiNow <= 30 && lastCandleUp && volRatio >= 1.3) reversal.push("Oversold RSI with a high-volume green candle - capitulation bounce candidate.");
  if (rsiNow >= 70 && !lastCandleUp && volRatio >= 1.3) reversal.push("Overbought RSI with a high-volume red candle - blow-off top candidate.");
  for (const p of forming) reversal.push(`${p.name} forming (${p.bias}) - unconfirmed.`);
  for (const p of failed) reversal.push(`Failed ${p.bias} breakout: ${p.name}.`);

  /* ---- scenarios ---- */
  const resTxt = nearestRes ? fmt(nearestRes.price) : fmt(swingHigh);
  const supTxt = nearestSup ? fmt(nearestSup.price) : fmt(swingLow);
  const scenarios = {
    bullish: `A hold above ${supTxt} and a close through ${resTxt}${volRatio < 1 ? " on rising volume" : ""} opens the path toward ${fmt(nextTarget(levels, price, "up") ?? swingHigh)}. ${regime === "squeeze" ? "The volatility squeeze means the move, if it comes, could be fast." : ""}`.trim(),
    bearish: `Losing ${supTxt} would flip the structure; expect a test of ${fmt(nextTarget(levels, price, "down") ?? swingLow)}. ${rsiNow >= 70 ? "Overbought RSI makes a sharp pullback more likely." : ""}`.trim(),
  };

  /* ---- setup ---- */
  const { setup, setupReason } = buildSetup({ tf, price, score, dir, atrNow, atrPct, levels, swingHigh, swingLow, rsiNow, volRatio, breakout, confirmedPatterns: confirmedP, completed, forming, ema20, ema50, regime, gates: g, pa, range, candles, pivots, sma200 });

  const opportunityScore = clamp(Math.round(Math.abs(score) * 0.6 + (setup && setup.kind !== "watch" ? setup.confidence * 0.4 : 0)), 0, 100);

  return {
    timeframe: tf,
    candles: candles.length,
    price,
    outlook,
    score,
    opportunityScore,
    trend: { direction: dir, strength, ema20, ema50, sma200 },
    momentum: { rsi: rsiNow, macdHist: hist, macdCross, roc },
    volume: { last: volLast, avg20: volAvg, ratio: volRatio, trend: volTrend, note: volNote },
    volatility: { atr: atrNow, atrPct, bbWidth: bbw, regime, note: volaNote },
    levels,
    trendlines: tls,
    fib,
    volumePoc: poc,
    vwap: vwapNow,
    patterns: { all: pats, confirmed: confirmedP, completed, forming, failed, invalidated },
    breakout,
    reasons,
    scenarios,
    setup,
    setupReason,
    weakeningMomentum: weakening,
    reversalSigns: reversal,
  };
}

function nextTarget(levels: Level[], price: number, dirn: "up" | "down"): number | null {
  const ls = dirn === "up" ? levels.filter((l) => l.price > price).sort((a, b) => a.price - b.price) : levels.filter((l) => l.price < price).sort((a, b) => b.price - a.price);
  return ls[1]?.price ?? ls[0]?.price ?? null;
}

interface SetupInput {
  tf: Timeframe; price: number; score: number; dir: "up" | "down" | "sideways"; atrNow: number; atrPct: number;
  levels: Level[]; swingHigh: number; swingLow: number; rsiNow: number; volRatio: number;
  breakout: TimeframeAnalysis["breakout"]; confirmedPatterns: Pattern[]; completed: Pattern[]; forming: Pattern[]; ema20: number; ema50: number; regime: string;
  gates: Required<GateOptions>;
  /** Stage 60 price-action event (only when its switch is on), the range (range mode), candles and pivots. */
  pa?: PaSignal | null; range?: RangeInfo | null; candles?: Candle[]; pivots?: Pivot[];
  sma200?: number | null;
}

function buildSetup(i: SetupInput): { setup: Setup | null; setupReason: string } {
  const abs = Math.abs(i.score);
  const issues: string[] = [];
  if (abs < 15 && !i.pa) issues.push("Score is inside the neutral band (-15 to +15): no directional edge on this timeframe yet.");
  if (i.atrPct > 0.12) issues.push(`Volatility is extreme (ATR ${(i.atrPct * 100).toFixed(1)}% of price): stops cannot be placed sensibly; treat as untradeable until it calms.`);
  if (i.volRatio < 0.5) issues.push(`Low volume: ${i.volRatio.toFixed(2)}x the 20-period average. No trade until participation returns.`);

  // Side: score sign; when neutral, lean with the trend so targets are still meaningful.
  // Stage 60: a price-action event (failed breakout, sweep, retest, range edge) decides the side when its switch is on.
  const side: Setup["side"] = i.pa ? i.pa.side : i.score > 0 ? "LONG" : i.score < 0 ? "SHORT" : i.dir === "down" ? "SHORT" : i.dir === "up" ? "LONG" : i.price >= i.ema50 ? "LONG" : "SHORT";
  const sideSign = side === "LONG" ? 1 : -1;
  const sups = i.levels.filter((l) => l.kind === "support").sort((a, b) => b.price - a.price);
  const ress = i.levels.filter((l) => l.kind === "resistance").sort((a, b) => a.price - b.price);
  const reasons: string[] = [];
  const invalid: string[] = [];
  // ---- Confirmation gates (all must pass; each miss is recorded so the UI can say what is still needed) ----
  // A completed pattern (target already reached) is NOT a trigger: entering there is chasing the move.
  const confirmGaps: string[] = [];
  const freshBreak = (side === "LONG" && i.breakout.type === "breakout") || (side === "SHORT" && i.breakout.type === "breakdown");
  const patternTrigger = i.confirmedPatterns.some((p) => (side === "LONG" ? p.bias === "bullish" : p.bias === "bearish"));
  const paTrigger = !!i.pa && i.pa.side === side;
  // Retest mode: a fresh break is not enough on its own; the retest that holds is the trigger.
  const trigger = (i.gates.retest ? false : freshBreak) || patternTrigger || paTrigger;
  if (paTrigger) {
    // A price-action trade can run against a mild score (a failed breakout fades the move that made the score);
    // it is only refused when the score is beyond the band against it.
    if (sideSign * i.score < -i.gates.band) confirmGaps.push(`Score ${i.score > 0 ? "+" : ""}${i.score} is beyond the band against this ${side.toLowerCase()}: the ${PA_LABEL[i.pa!.kind].toLowerCase()} is not enough on its own.`);
    reasons.push(`${PA_LABEL[i.pa!.kind]}: ${i.pa!.note}`);
  } else if (abs < i.gates.band) confirmGaps.push(`Score ${i.score > 0 ? "+" : ""}${i.score} is inside the ±${i.gates.band} confirmation band.`);
  if (!trigger) confirmGaps.push(i.gates.retest && freshBreak ? "Fresh breakout: waiting for the retest of the broken level to hold before it counts." : side === "LONG" ? "No bullish trigger yet: needs a close above resistance or a confirmed bullish pattern." : "No bearish trigger yet: needs a close below support or a confirmed bearish pattern.");
  // No conflicting votes: against the chart's own trend, only a labeled reversal with stricter conditions.
  if (i.gates.withTrend && i.dir !== "sideways" && (side === "LONG" ? i.dir === "down" : i.dir === "up") && !(i.pa && i.pa.kind !== "retest" && i.pa.kind !== "range-edge")) {
    const swing = i.candles && i.pivots ? closedPastSwing(i.candles, i.pivots, side) : null;
    if (swing == null || abs < i.gates.band + 10) confirmGaps.push(`Counter-trend ${side.toLowerCase()} (the chart trends ${i.dir}): a labeled reversal needs a close past the last swing ${side === "LONG" ? "high" : "low"} and a score beyond ±${i.gates.band + 10}.`);
    else reasons.push(`Labeled reversal: against the ${i.dir}trend, but the close broke the last swing ${side === "LONG" ? "high" : "low"} (${fmt(swing)}) with a score of ${i.score > 0 ? "+" : ""}${i.score}.`);
  }
  // Range mode: the middle of a range is a coin flip; only its edges are traded.
  if (i.gates.rangeMode && i.range && i.range.zone === "middle") confirmGaps.push(`Middle of the ${fmt(i.range.support)} to ${fmt(i.range.resistance)} range (${Math.round(i.range.position * 100)}% up it): range mode only trades the edges.`);
  if (i.volRatio < i.gates.volMin) confirmGaps.push(`Volume ${i.volRatio.toFixed(2)}x average: a confirmation needs at least ${i.gates.volMin}x.`);
  const stretch = Math.abs(i.price - i.ema20) / Math.max(i.atrNow, 1e-12);
  if (stretch > i.gates.stretchMax) confirmGaps.push(`Price is ${stretch.toFixed(1)} ATR from the 20 EMA: overextended, wait for a pullback instead of chasing.`);
  if (side === "LONG" && i.rsiNow > 78) confirmGaps.push(`RSI ${i.rsiNow.toFixed(0)} is extreme for a new long.`);
  if (side === "SHORT" && i.rsiNow < 22) confirmGaps.push(`RSI ${i.rsiNow.toFixed(0)} is extreme for a new short.`);
  if (i.regime === "expanded") confirmGaps.push("Volatility regime is expanded (Bollinger width in its top 15%): stops get hit by noise; wait for it to settle.");
  let kind: Setup["kind"] = confirmGaps.length ? "speculative" : "confirmed";
  reasons.push(kind === "confirmed" ? "Confirmed: strong score, a trigger in the trade direction, healthy volume, not overextended." : "Speculative: directional bias, but not every confirmation gate passes yet - size smaller or wait.");

  // Stage 61: the trend plan decides what is Confirmed. Everything else stays a speculative idea with the old levels.
  const trendGaps = i.gates.plan === "trend" ? trendPlanGaps(i, side) : null;
  if (trendGaps && !trendGaps.length && !issues.length) return trendSetup(i, side);

  let entry: Setup["entry"];
  let sl1: number;
  let sl2: number;
  let tps: { price: number; basis: string; reliable: boolean }[] = [];
  let sl1Reliable = true;
  let sl2Reliable = true;
  const slMin = i.gates.slMinAtr, slBuf = i.gates.slBufAtr;
  // Stage 60: price-action entries. Reversals (failed breakout, sweep, failed retest) enter near the close with the
  // stop beyond the wick; a retest enters at the broken level; a range edge enters at the edge.
  const pa = paTrigger ? i.pa! : null;
  const paEntry: Setup["entry"] | null = !pa ? null
    : pa.kind === "retest" ? (side === "LONG" ? { low: pa.level, high: pa.level + i.atrNow * 0.5, mid: pa.level + i.atrNow * 0.25, type: "breakout" } : { low: pa.level - i.atrNow * 0.5, high: pa.level, mid: pa.level - i.atrNow * 0.25, type: "breakout" })
    : pa.kind === "range-edge" ? (side === "LONG" ? { low: pa.level, high: pa.level + i.atrNow * 0.6, mid: pa.level + i.atrNow * 0.3, type: "pullback" } : { low: pa.level - i.atrNow * 0.6, high: pa.level, mid: pa.level - i.atrNow * 0.3, type: "pullback" })
    : side === "LONG" ? { low: i.price - i.atrNow * 0.4, high: i.price, mid: i.price - i.atrNow * 0.2, type: "pullback" } : { low: i.price, high: i.price + i.atrNow * 0.4, mid: i.price + i.atrNow * 0.2, type: "pullback" };
  const paStop: number | null = !pa ? null : pa.kind === "retest" ? (side === "LONG" ? pa.level - i.atrNow * slMin : pa.level + i.atrNow * slMin) : side === "LONG" ? pa.stopAnchor - i.atrNow * slBuf : pa.stopAnchor + i.atrNow * slBuf;

  if (side === "LONG") {
    const s1 = sups[0];
    const pullback = s1 && (i.price - s1.price) / i.price < i.atrPct * 2.5;
    if (paEntry) {
      entry = paEntry;
    } else if (i.breakout.type === "breakout" && i.breakout.level) {
      entry = { low: i.breakout.level, high: i.breakout.level + i.atrNow * 0.5, mid: i.breakout.level + i.atrNow * 0.25, type: "breakout" };
      reasons.push(`Entry on a retest of the broken level ${fmt(i.breakout.level)}.`);
    } else if (pullback && s1) {
      entry = { low: s1.price, high: s1.price + i.atrNow * 0.6, mid: s1.price + i.atrNow * 0.3, type: "pullback" };
      reasons.push(`Pullback entry into support at ${fmt(s1.price)} (${s1.touches} touches).`);
    } else {
      entry = { low: i.price - i.atrNow * 0.4, high: i.price, mid: i.price - i.atrNow * 0.2, type: "market" };
      reasons.push("No clean pullback level nearby - scale in near market with a tight ATR stop.");
    }
    const below = sups.filter((s) => s.price < entry.low);
    // structural stop: under the broken level for breakout entries (a close back below it is the invalidation),
    // else under the nearest support if it is within 2.5 ATR, else a 1.5 ATR stop
    const structL = paStop != null ? paStop : entry.type === "breakout" ? entry.low - i.atrNow * slMin : below[0] ? below[0].price - i.atrNow * slBuf : null;
    sl1Reliable = structL != null && entry.low - structL <= i.atrNow * (slMin + 1.7);
    sl1 = sl1Reliable ? Math.min(structL!, entry.low - i.atrNow * slMin) : entry.low - i.atrNow * (slMin + 0.7);
    const struct2L = below.find((b) => b.price - i.atrNow * slBuf < sl1 - i.atrNow * 0.5 && entry.low - b.price <= i.atrNow * (slMin + 3.7));
    sl2Reliable = !!struct2L;
    sl2 = struct2L ? struct2L.price - i.atrNow * slBuf : sl1 - i.atrNow * 1.0;
    const above = ress.filter((r) => r.price > entry.high + i.atrNow * 1.0);
    tps = [
      { price: above[0]?.price ?? entry.mid + i.atrNow * 2, basis: above[0] ? `nearest resistance (${above[0].touches} touches)` : "2x ATR extension (no structural level)", reliable: !!above[0] },
      { price: above[1]?.price ?? Math.max(i.swingHigh, entry.mid + i.atrNow * 3.5), basis: above[1] ? "second resistance" : "swing high / 3.5x ATR (no structural level)", reliable: !!above[1] },
      { price: Math.max(i.swingHigh, above[2]?.price ?? 0, entry.mid + i.atrNow * 5), basis: above[2] ? "third resistance / swing high" : "swing high or 5x ATR extension (no structural level)", reliable: !!above[2] },
    ];
    if (above[3]) tps.push({ price: above[3].price, basis: `fourth resistance (${above[3].touches} touches)`, reliable: true });
    invalid.push(`A candle close below ${fmt(sl1)} invalidates the setup.`);
    if (i.ema50 < i.price) invalid.push(`Loss of the 50 EMA (${fmt(i.ema50)}) with rising volume.`);
    if (i.rsiNow >= 70) invalid.push("RSI is already overbought; a bearish MACD cross would remove the edge.");
  } else {
    const r1 = ress[0];
    const pullback = r1 && (r1.price - i.price) / i.price < i.atrPct * 2.5;
    if (paEntry) {
      entry = paEntry;
    } else if (i.breakout.type === "breakdown" && i.breakout.level) {
      entry = { low: i.breakout.level - i.atrNow * 0.5, high: i.breakout.level, mid: i.breakout.level - i.atrNow * 0.25, type: "breakout" };
      reasons.push(`Entry on a retest of the broken support ${fmt(i.breakout.level)} from below.`);
    } else if (pullback && r1) {
      entry = { low: r1.price - i.atrNow * 0.6, high: r1.price, mid: r1.price - i.atrNow * 0.3, type: "pullback" };
      reasons.push(`Short into resistance at ${fmt(r1.price)} (${r1.touches} touches).`);
    } else {
      entry = { low: i.price, high: i.price + i.atrNow * 0.4, mid: i.price + i.atrNow * 0.2, type: "market" };
      reasons.push("No clean rally level nearby - scale in near market with a tight ATR stop.");
    }
    const above = ress.filter((r) => r.price > entry.high);
    const structS = paStop != null ? paStop : entry.type === "breakout" ? entry.high + i.atrNow * slMin : above[0] ? above[0].price + i.atrNow * slBuf : null;
    sl1Reliable = structS != null && structS - entry.high <= i.atrNow * (slMin + 1.7);
    sl1 = sl1Reliable ? Math.max(structS!, entry.high + i.atrNow * slMin) : entry.high + i.atrNow * (slMin + 0.7);
    const struct2S = above.find((b) => b.price + i.atrNow * slBuf > sl1 + i.atrNow * 0.5 && b.price - entry.high <= i.atrNow * (slMin + 3.7));
    sl2Reliable = !!struct2S;
    sl2 = struct2S ? struct2S.price + i.atrNow * slBuf : sl1 + i.atrNow * 1.0;
    const below = sups.filter((s) => s.price < entry.low - i.atrNow * 1.0);
    tps = [
      { price: below[0]?.price ?? entry.mid - i.atrNow * 2, basis: below[0] ? `nearest support (${below[0].touches} touches)` : "2x ATR extension (no structural level)", reliable: !!below[0] },
      { price: below[1]?.price ?? Math.min(i.swingLow, entry.mid - i.atrNow * 3.5), basis: below[1] ? "second support" : "swing low / 3.5x ATR (no structural level)", reliable: !!below[1] },
      { price: Math.min(i.swingLow, below[2]?.price ?? Infinity, entry.mid - i.atrNow * 5), basis: below[2] ? "third support / swing low" : "swing low or 5x ATR extension (no structural level)", reliable: !!below[2] },
    ];
    if (below[3]) tps.push({ price: below[3].price, basis: `fourth support (${below[3].touches} touches)`, reliable: true });
    invalid.push(`A candle close above ${fmt(sl1)} invalidates the setup.`);
    if (i.ema50 > i.price) invalid.push(`Reclaim of the 50 EMA (${fmt(i.ema50)}) with rising volume.`);
    if (i.rsiNow <= 30) invalid.push("RSI is already oversold; a bullish MACD cross would remove the edge.");
  }

  let risk = Math.abs(entry.mid - sl1);
  if (risk <= 0) {
    sl1 = side === "LONG" ? entry.mid - i.atrNow * (slMin + 0.7) : entry.mid + i.atrNow * (slMin + 0.7);
    sl1Reliable = false;
    risk = i.atrNow * (slMin + 0.7);
    issues.push("Level structure too tight for a structural stop; SL1 is a 1.5x ATR stop.");
  }
  const takeProfits = tps.map((t, idx) => ({ label: `TP${idx + 1}`, price: t.price, basis: t.basis, rr: round2(Math.abs(t.price - entry.mid) / risk), reliable: t.reliable }));
  // ensure TPs are strictly ordered in trade direction
  const ordered = takeProfits.every((t, idx) => idx === 0 || (side === "LONG" ? t.price > takeProfits[idx - 1].price : t.price < takeProfits[idx - 1].price));
  if (!ordered) {
    for (let k = 1; k < takeProfits.length; k++) {
      const prev = takeProfits[k - 1].price;
      if (side === "LONG" ? takeProfits[k].price <= prev : takeProfits[k].price >= prev) {
        takeProfits[k].price = side === "LONG" ? prev + i.atrNow * 1.5 : prev - i.atrNow * 1.5;
        takeProfits[k].basis += " (adjusted for ordering)";
        takeProfits[k].rr = round2(Math.abs(takeProfits[k].price - entry.mid) / risk);
      }
    }
  }
  const rr2 = takeProfits[1].rr;
  if (takeProfits[0].rr < 0.8) issues.push(`TP1 pays only ${takeProfits[0].rr}R against the structural stop: reward does not justify the risk until price pulls back or the stop can tighten.`);
  if (kind === "confirmed" && takeProfits[0].rr < i.gates.tp1Min) { confirmGaps.push(`TP1 pays ${takeProfits[0].rr}R: a confirmation needs at least ${i.gates.tp1Min}R to the first target.`); kind = "speculative"; }
  if (kind === "confirmed" && rr2 < i.gates.tp2Min) { confirmGaps.push(`TP2 pays ${rr2}R: a confirmation needs at least ${i.gates.tp2Min}R to the second target.`); kind = "speculative"; }
  if (kind === "confirmed" && !sl1Reliable) { confirmGaps.push("No structural level for the stop (ATR stop only): confirmations need a level-based stop."); kind = "speculative"; }
  if (trendGaps) {
    // Not a trend-plan trade: say which of its rules is missing instead of the old gates.
    confirmGaps.splice(0, confirmGaps.length, ...trendGaps);
    kind = "speculative";
    reasons[reasons.findIndex((x) => /^(Confirmed|Speculative): /.test(x))] = "Speculative: directional bias, but not every rule of the trend plan passes - size smaller or wait.";
  }
  if (issues.length) kind = "watch";

  const stopLosses = [
    { label: "SL1", price: sl1, basis: sl1Reliable ? (entry.type === "breakout" ? (side === "LONG" ? `${slMin} ATR below the broken level` : `${slMin} ATR above the broken level`) : side === "LONG" ? `below nearest support + ${slBuf} ATR` : `above nearest resistance + ${slBuf} ATR`) : `${(slMin + 0.7).toFixed(1)}x ATR stop (no structural level within ${(slMin + 1.7).toFixed(1)} ATR)`, pctFromEntry: round2(((sl1 - entry.mid) / entry.mid) * 100), reliable: sl1Reliable },
    { label: "SL2", price: sl2, basis: sl2Reliable ? "wider structural stop (second level)" : "SL1 plus 1x ATR (no second structural level)", pctFromEntry: round2(((sl2 - entry.mid) / entry.mid) * 100), reliable: sl2Reliable },
  ];

  const style = styleFor(i.tf);
  const { holdingPeriod, holdingReason } = holding(i.tf, i.atrPct, takeProfits[1].rr);

  let confidence = 40 + Math.min(35, abs * 0.5);
  if (kind === "confirmed") confidence += 10;
  if (kind === "watch") confidence -= 20;
  if (i.volRatio >= 1.5) confidence += 5;
  if (rr2 >= 2) confidence += 5;
  if (i.regime === "expanded") confidence -= 8;
  confidence = clamp(Math.round(confidence), 20, 90);
  const leverage = adviseLeverage({ entry: entry.mid, sl1, sl2, kind, atrPct: i.atrPct, regime: i.regime, tf: i.tf, confidence });

  return {
    setup: {
      side, kind, quality: { tradeable: kind !== "watch", issues, confirmGaps }, entry, takeProfits, stopLosses, riskRewardTp2: rr2, leverage, confidence, style, holdingPeriod, holdingReason,
      invalidation: invalid,
      reasons,
      exitEarlyIf: side === "LONG"
        ? ["A full-bodied red candle closes below the entry zone on volume ≥1.5× average.", "MACD crosses bearish before TP1 is reached.", "A bearish pattern completes on a higher timeframe."]
        : ["A full-bodied green candle closes above the entry zone on volume ≥1.5× average.", "MACD crosses bullish before TP1 is reached.", "A bullish pattern completes on a higher timeframe."],
      takeProfitWhen: ["Take 30-40% at TP1 and move SL1 to break-even.", "Take another 30-40% at TP2; trail the rest with the 20 EMA.", "Close the remainder at TP3 or on a momentum-divergence signal."],
    },
    setupReason: issues.join(" "),
  };
}

/** Pure: which trend-plan rules this chart still misses (empty = a Confirmed Trade). */
function trendPlanGaps(i: SetupInput, side: Setup["side"]): string[] {
  const long = side === "LONG", sign = long ? 1 : -1;
  const gaps: string[] = [];
  if (!TREND_PLAN.tfs.includes(i.tf)) gaps.push(`${i.tf} setups are not sent as Confirmed: on five years of real prices they lost money after trading costs. Confirmed Trades come from 4h and 1d.`);
  if (sign * i.score < i.gates.band) gaps.push(`Score ${i.score > 0 ? "+" : ""}${i.score} is inside the ±${i.gates.band} confirmation band.`);
  if (i.sma200 == null) gaps.push("Fewer than 200 candles of history: the long-term trend cannot be read yet.");
  else if (long ? i.price <= i.sma200 : i.price >= i.sma200) gaps.push(`Price is ${long ? "below" : "above"} the 200 SMA (${fmt(i.sma200)}): a ${side.toLowerCase()} would go against the long-term trend.`);
  const stretch = (sign * (i.price - i.ema20)) / Math.max(i.atrNow, 1e-12);
  if (stretch < i.gates.trendStretch) gaps.push(`The move is not strong enough yet: price is ${stretch.toFixed(1)} ATR ${long ? "above" : "below"} the 20 EMA, the trend plan needs ${i.gates.trendStretch}.`);
  return gaps;
}

/** Stage 61: a Confirmed Trade under the trend plan. Every level is a fixed number of ATRs from the current price. */
function trendSetup(i: SetupInput, side: Setup["side"]): { setup: Setup; setupReason: string } {
  const long = side === "LONG", sign = long ? 1 : -1, A = i.atrNow, p = i.price;
  const at = (n: number) => p + sign * n * A;
  const entry: Setup["entry"] = { low: p - TREND_PLAN.zone * A, high: p + TREND_PLAN.zone * A, mid: p, type: "market" };
  const sl1 = at(-TREND_PLAN.stop), sl2 = at(-TREND_PLAN.stop2);
  const takeProfits = TREND_PLAN.tp.map((n, k) => ({ label: `TP${k + 1}`, price: Math.max(at(n), p * 0.02), basis: `${n} ATR from entry (one ATR = one average candle)`, rr: round2(n / TREND_PLAN.stop), reliable: true }));
  const pct = (x: number) => round2(((x - p) / p) * 100);
  const stopLosses = [
    { label: "SL1", price: sl1, basis: `${TREND_PLAN.stop} ATR ${long ? "below" : "above"} entry: outside normal candle noise`, pctFromEntry: pct(sl1), reliable: true },
    { label: "SL2", price: sl2, basis: `${TREND_PLAN.stop2} ATR ${long ? "below" : "above"} entry`, pctFromEntry: pct(sl2), reliable: true },
  ];
  const stretch = (sign * (p - i.ema20)) / Math.max(A, 1e-12);
  const rr2 = takeProfits[1].rr;
  let confidence = 50 + Math.min(35, Math.abs(i.score) * 0.5);
  if (i.volRatio >= 1.5) confidence += 5;
  confidence = clamp(Math.round(confidence), 20, 90);
  const { holdingPeriod, holdingReason } = holding(i.tf, i.atrPct, rr2 * 1.7);
  const setup: Setup = {
    side, kind: "confirmed", quality: { tradeable: true, issues: [], confirmGaps: [] }, entry, takeProfits, stopLosses, riskRewardTp2: rr2,
    leverage: adviseLeverage({ entry: p, sl1, sl2, kind: "confirmed", atrPct: i.atrPct, regime: i.regime, tf: i.tf, confidence }),
    confidence, style: styleFor(i.tf), holdingPeriod, holdingReason,
    invalidation: [`Price reaching ${fmt(sl1)} ends the trade. The stop is wide on purpose: do not tighten it before TP1.`],
    reasons: [
      `Confirmed by the trend plan: a strong ${i.tf} move ${long ? "above" : "below"} the 200 SMA (${fmt(i.sma200!)}), ${stretch.toFixed(1)} ATR from the 20 EMA, score ${i.score > 0 ? "+" : ""}${i.score}.`,
      "Entry near the current price: this plan follows strength instead of waiting for a pullback.",
    ],
    exitEarlyIf: ["Nothing before TP1 or the stop: the plan was tested without early exits."],
    takeProfitWhen: ["Take 30% at TP1 and move the stop to your entry.", "Take 30% at TP2.", "Close the last 40% at TP3."],
  };
  return { setup, setupReason: "" };
}

function styleFor(tf: Timeframe): TradeStyle {
  if (tf === "1m" || tf === "5m") return "scalp";
  if (tf === "15m" || tf === "30m" || tf === "1h") return "day trade";
  if (tf === "4h" || tf === "12h" || tf === "1d") return "swing";
  return "position";
}

function holding(tf: Timeframe, atrPct: number, rr: number) {
  // Expected bars to reach TP2 ≈ RR × (risk/ATR). Risk ≈ 1.5 ATR, so bars ≈ 1.5 × RR; add a buffer.
  const bars = Math.max(3, Math.round(rr * 2.2));
  const mins: Record<Timeframe, number> = { "1m": 1, "5m": 5, "15m": 15, "30m": 30, "1h": 60, "4h": 240, "12h": 720, "1d": 1440, "1w": 10080, "1M": 43200 };
  const totalMin = bars * mins[tf];
  const human = totalMin < 120 ? `${totalMin} min` : totalMin < 48 * 60 ? `${Math.round(totalMin / 60)} h` : totalMin < 60 * 24 * 21 ? `${Math.round(totalMin / 1440)} days` : `${Math.round(totalMin / 10080)} weeks`;
  return {
    holdingPeriod: `~${human}`,
    holdingReason: `At the current ATR (${(atrPct * 100).toFixed(2)}% per candle) the TP2 distance (${rr}R) typically takes about ${bars} ${tf} candles to resolve. Re-evaluate if the move stalls beyond that.`,
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const round2 = (v: number) => Math.round(v * 100) / 100;

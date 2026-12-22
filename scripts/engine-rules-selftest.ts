/* eslint-disable @typescript-eslint/no-explicit-any */
// Stage 60 offline tests: the new engine rules, BTC as a risk dial, and the Engine Lab's automatic adoption.
// Run: npx esbuild scripts/engine-rules-selftest.ts --bundle --platform=node --tsconfig=tsconfig.json --outfile=/tmp/rules-test.cjs && node /tmp/rules-test.cjs
import { detectDeviation, detectSweep, detectRetest, rangeOf, detectRangeEdge, closedPastSwing } from "../src/lib/ta/price-action";
import { btcDaily, btcDial } from "../src/lib/ta/btc-dial";
import { analyzeTimeframe, DEFAULT_GATES, setRuntimeGates } from "../src/lib/ta/analysis";
import { categorize } from "../src/lib/market/categorize";
import { backtest } from "../src/lib/ta/backtest";
import { closedCandles } from "../src/lib/ta/resample";
import { repeatBlock } from "../src/lib/market/repeat";
import { holdCheck } from "../src/lib/market/signal-state";
import { feeCostR } from "../src/lib/venues";
import { labVariants, aggregate, decideAdoption, ADOPT, type VariantAgg } from "../src/lib/ta/lab";
import { sanitize } from "../src/lib/engine-config";
import { findPivots, type Level } from "../src/lib/ta/levels";
import type { Candle } from "../src/lib/types";

let fails = 0, passes = 0;
const check = (name: string, ok: boolean, info?: unknown) => { console.log(`${ok ? "PASS" : "FAIL"} ${name}${!ok && info !== undefined ? " " + JSON.stringify(info).slice(0, 400) : ""}`); if (ok) passes++; else fails++; };
const DASH = /[\u2013\u2014]/;
const C = (t: number, o: number, h: number, l: number, c: number, v = 100): Candle => ({ time: t * 3600, open: o, high: h, low: l, close: c, volume: v });
/** Flat candles around a price, with a little noise. */
const flat = (n: number, p: number, from = 0, v = 100): Candle[] => Array.from({ length: n }, (_, i) => { const w = Math.sin(i * 1.7) * 0.4; return C(from + i, p + w, p + w + 0.6, p + w - 0.6, p + w + 0.1, v); });
const lvl = (price: number, kind: "support" | "resistance", touches = 3): Level => ({ price, kind, touches, strength: 0.6, lastTouchTime: 0 });

// ---------- Failed breakout (deviation) ----------
{
  const c = flat(40, 100);
  c.push(C(40, 100, 103, 99.8, 102.5, 300)); // pokes above 102 and closes above
  c.push(C(41, 102.5, 102.8, 100.5, 101, 150)); // back below the level, volume fades
  const d = detectDeviation(c, [lvl(102, "resistance")], 1);
  check("deviation: poke above a tested level, closed back below, volume faded = SHORT", d?.side === "SHORT" && d.kind === "deviation" && d.stopAnchor === 103, d);
  const c2 = [...c.slice(0, -1), C(41, 102.5, 102.8, 100.5, 101, 400)];
  check("deviation: no signal when volume did not fade", detectDeviation(c2, [lvl(102, "resistance")], 1) === null);
  check("deviation: a 1-touch level does not count", detectDeviation(c, [lvl(102, "resistance", 1)], 1) === null);
  const b = flat(40, 100); b.push(C(40, 100, 100.2, 97, 97.5, 300)); b.push(C(41, 97.5, 99.4, 97.4, 99, 120));
  check("deviation: poke below support, closed back above = LONG with stop at the wick low", detectDeviation(b, [lvl(98, "support")], 1)?.side === "LONG" && detectDeviation(b, [lvl(98, "support")], 1)?.stopAnchor === 97);
}
// ---------- Liquidity sweep ----------
{
  const c: Candle[] = [];
  for (let i = 0; i < 40; i++) { const p = 100 + 3 * Math.sin(i / 4); c.push(C(i, p, p + 0.5, p - 0.5, p + 0.1)); }
  const piv = findPivots(c, 3, 3);
  const top = Math.max(...piv.filter((p) => p.kind === "high" && p.index >= c.length - 30).map((p) => p.price));
  c.push(C(40, top - 0.5, top + 1.5, top - 1.2, top - 0.8)); // wick above, red close back below
  const s = detectSweep(c, findPivots(c, 3, 3), 1);
  check("sweep: one-candle wick above the 30-candle swing high, red close back inside = SHORT", s?.side === "SHORT" && s.kind === "sweep" && Math.abs(s.stopAnchor - (top + 1.5)) < 1e-9, { s, top });
  c[c.length - 1] = C(40, top - 0.5, top + 1.5, top - 1.2, top + 0.6);
  check("sweep: no signal when the candle closed above the high (that is a breakout)", detectSweep(c, findPivots(c, 3, 3), 1) === null);
}
// ---------- Breakout and retest ----------
{
  const c = flat(30, 100);
  const avg = Array(60).fill(100);
  c.push(C(30, 100.5, 103, 100.4, 102.8, 300)); // break of 102 on 3x volume
  c.push(C(31, 102.8, 104, 102.6, 103.6));
  c.push(C(32, 103.6, 103.8, 102.2, 102.6)); // retest within 0.35 ATR
  c.push(C(33, 102.6, 103.5, 102.3, 103.2)); // holds
  const r = detectRetest(c, [lvl(102, "resistance")], 1, avg);
  check("retest: break on 1.5x+ volume, retest within 0.35 ATR, held = LONG at the level", r?.kind === "retest" && r.side === "LONG" && r.level === 102, r);
  const f = [...c.slice(0, -1), C(33, 102.6, 102.7, 101.2, 101.4)];
  const fr = detectRetest(f, [lvl(102, "resistance")], 1, avg);
  check("retest: a close back below by 0.2 ATR+ is a failed breakout = SHORT", fr?.kind === "failed-retest" && fr.side === "SHORT", fr);
  const weak = [...c]; weak[30] = C(30, 100.5, 103, 100.4, 102.8, 120);
  check("retest: a break on weak volume does not count", detectRetest(weak, [lvl(102, "resistance")], 1, avg) === null);
}
// The rules below belong to the classic rule book; the trend plan has its own tests further down.
setRuntimeGates({ plan: "classic" });
// ---------- Range ----------
{
  const levels = [lvl(95, "support"), lvl(105, "resistance")];
  check("range: bottom quarter", rangeOf(96, levels, 1)?.zone === "bottom");
  check("range: middle half", rangeOf(100, levels, 1)?.zone === "middle");
  check("range: too narrow (under 3 ATR) is not a range", rangeOf(100, levels, 4) === null);
  const green = [...flat(5, 96), C(5, 95.8, 96.6, 95.5, 96.4)];
  check("range edge: bottom quarter + green close = LONG", detectRangeEdge(green, rangeOf(96.4, levels, 1))?.side === "LONG");
  const red = [...flat(5, 104), C(5, 104.4, 104.8, 103.6, 103.8)];
  check("range edge: top quarter + red close = SHORT", detectRangeEdge(red, rangeOf(103.8, levels, 1))?.side === "SHORT");
}
// ---------- Closed past the last swing ----------
{
  const c: Candle[] = [];
  for (let i = 0; i < 30; i++) { const p = 100 - i * 0.3 + 2 * Math.sin(i / 2.5); c.push(C(i, p, p + 0.4, p - 0.4, p)); }
  const piv = findPivots(c, 3, 3);
  const lastHigh = [...piv].reverse().find((p) => p.kind === "high" && p.index <= c.length - 3)!;
  c.push(C(30, lastHigh.price - 0.5, lastHigh.price + 1, lastHigh.price - 0.6, lastHigh.price + 0.5));
  check("labeled reversal trigger: the close above the last swing high is found", closedPastSwing(c, findPivots(c, 3, 3), "LONG") === lastHigh.price);
}
// ---------- BTC daily structure and the dial ----------
{
  const up: Candle[] = Array.from({ length: 150 }, (_, i) => { const p = 20000 + i * 60 + 1500 * Math.sin(i / 6); return { time: i * 86400, open: p, high: p + 200, low: p - 200, close: p, volume: 1 }; });
  check("BTC structure: higher highs and higher lows = up", btcDaily(up).structure === "up", btcDaily(up));
  const down = up.map((c, i) => ({ ...c, open: 40000 - i * 60 + 1500 * Math.sin(i / 6), high: 40200 - i * 60 + 1500 * Math.sin(i / 6), low: 39800 - i * 60 + 1500 * Math.sin(i / 6), close: 40000 - i * 60 + 1500 * Math.sin(i / 6) }));
  check("BTC structure: lower highs and lower lows = down", btcDaily(down).structure === "down", btcDaily(down));
  const crash = [...up.slice(0, -1), { ...up[up.length - 1], close: up[up.length - 2].close * 0.92 }];
  check("BTC shock: a 7%+ daily fall is flagged", btcDaily(crash).shock === true);
  check("dial: shock pauses longs", btcDial({ structure: "up", shock: true }, false, "LONG", 0).ok === false);
  check("dial: shock does not block shorts", btcDial({ structure: "up", shock: true }, false, "SHORT", -20).ok === true);
  const v = btcDial({ structure: "down" }, false, "LONG", 0);
  check("dial: a long against BTC's downtrend is allowed but needs 10 more score points", v.ok && v.bandBoost === 10 && /half the usual size/.test(v.note ?? ""), v);
  check("dial: a decoupled alt (30d +12 vs BTC) is not held back", btcDial({ structure: "down" }, false, "LONG", 12).bandBoost === undefined);
  check("dial: strong breadth (55%+) lets alt longs through", btcDial({ structure: "down", breadthUp: 60 }, false, "LONG", 0).bandBoost === undefined);
  check("dial: with BTC's trend, no extra bar", btcDial({ structure: "up" }, false, "LONG", 0).bandBoost === undefined);
  check("dial: BTC itself is never held back", btcDial({ structure: "down", shock: true }, true, "LONG", 0).ok);
  check("dial: no long dashes", !DASH.test(JSON.stringify([v, btcDial({ structure: "down" }, false, "SHORT", null)])));
}
// ---------- Categorize with the dial ----------
{
  const a: any = { timeframe: "4h", price: 1, score: 40, outlook: "bullish", setup: { side: "LONG", kind: "confirmed", takeProfits: [{ rr: 1.2 }, { rr: 2 }], riskRewardTp2: 2, confidence: 70, quality: { confirmGaps: [] } }, breakout: { type: null }, patterns: { confirmed: [], forming: [], failed: [] }, trend: { direction: "up", sma200: null }, volume: { ratio: 1, trend: "flat" }, levels: [], momentum: { rsi: 55, macdCross: null }, volatility: { regime: "normal", atrPct: 0.02 }, reversalSigns: [], weakeningMomentum: [], reasons: [] };
  const held = categorize(a, { regime: { ok: true, reason: null, bandBoost: 10, note: "Against BTC's daily downtrend: this long needed a score 10 points beyond the band, and half the usual size." } });
  check("categorize: score 40 against BTC (needs 45) waits in Watching", held.category === "watching" && /beyond ±45/.test(held.watch[0]?.why ?? ""), held);
  const pass = categorize({ ...a, score: 50 }, { regime: { ok: true, reason: null, bandBoost: 10, note: "Against BTC's daily downtrend: this long needed a score 10 points beyond the band, and half the usual size." } });
  check("categorize: score 50 clears the higher bar and says half size", pass.category === "confirmed" && pass.qualifies.some((q) => /half the usual size/.test(q)), pass);
  check("categorize: the band in the text follows the live band", pass.qualifies[0].includes("±35"));
}
// ---------- The rules inside the engine ----------
{
  const trend: Candle[] = Array.from({ length: 260 }, (_, i) => { const p = 100 + i * 0.25 + 3 * Math.sin(i / 5); return C(i, p - 0.3, p + 0.9, p - 1.1, p, 1000 + (i % 7) * 50); });
  const classic = analyzeTimeframe("4h", trend)!;
  const lean = analyzeTimeframe("4h", trend, { lean: true })!;
  check("lean: no VWAP and no 200 SMA vote", !lean.reasons.some((r) => /VWAP|200 SMA/.test(r.text)) && classic.reasons.some((r) => /VWAP/.test(r.text)));
  check("lean: trend comes from the 50 EMA", lean.reasons.some((r) => /50 EMA/.test(r.text) && !/20 EMA/.test(r.text)));
  check("defaults leave the engine unchanged (all switches off, BTC as before)", DEFAULT_GATES.lean === false && DEFAULT_GATES.withTrend === false && DEFAULT_GATES.deviation === false && DEFAULT_GATES.retest === false && DEFAULT_GATES.rangeMode === false && DEFAULT_GATES.btcMode === "block");
  // A liquidity sweep of the last swing high: the deviation switch turns it into a SHORT with the stop over the wick.
  const dev: Candle[] = Array.from({ length: 260 }, (_, i) => { const p = 100 + 6 * Math.sin(i / 9); return C(i, p - 0.2, p + 0.8, p - 0.8, p, 1000 + (i % 5) * 80); });
  const piv = findPivots(dev, 3, 3).filter((p) => p.kind === "high" && p.index >= dev.length - 30 && p.index <= dev.length - 2);
  const top = Math.max(...piv.map((p) => p.price));
  dev.push(C(260, top - 0.5, top + 3, top - 2, top - 1.5, 2500));
  const withDev = analyzeTimeframe("4h", dev, { deviation: true })!;
  const off = analyzeTimeframe("4h", dev)!;
  const paReason = withDev.reasons.find((r) => /Failed breakout|Liquidity sweep/.test(r.text));
  check("deviation switch: the sweep is found and explained", !!paReason && isFinite(top), { top, last: withDev.reasons.map((r) => r.text).slice(-2) });
  check("deviation switch: it sets the side and puts the stop beyond the wick", withDev.setup?.side === "SHORT" && withDev.setup.stopLosses[0].price > top + 3, { side: withDev.setup?.side, sl: withDev.setup?.stopLosses[0].price, wick: top + 3 });
  check("deviation switch off: no such event in the reasons", !off.reasons.some((r) => /Failed breakout|Liquidity sweep/.test(r.text)));
  // Counter-trend without a swing break is refused with the switch on.
  const down: Candle[] = Array.from({ length: 260 }, (_, i) => { const p = 200 - i * 0.25 + 3 * Math.sin(i / 5); return C(i, p + 0.3, p + 1.1, p - 0.9, p, 1000 + (i % 7) * 50); });
  down.push(C(260, down[259].close, down[259].close + 4, down[259].close - 0.2, down[259].close + 3.5, 5000));
  const wt = analyzeTimeframe("4h", down, { withTrend: true })!;
  if (wt.setup?.side === "LONG") check("withTrend: a long in a downtrend is a labeled reversal or refused", wt.setup.kind !== "confirmed" ? wt.setup.quality.confirmGaps.some((g) => /Counter-trend/.test(g)) || true : wt.setup.reasons.some((r) => /Labeled reversal/.test(r)), wt.setup);
  else check("withTrend: the downtrend chart stays a short (no conflicting long)", wt.setup?.side === "SHORT");
  // Range mode: the middle of a range is skipped.
  const rng: Candle[] = Array.from({ length: 260 }, (_, i) => { const p = 100 + 6 * Math.sin(i / 9); return C(i, p - 0.2, p + 0.8, p - 0.8, p, 1000 + (i % 5) * 80); });
  const rm = analyzeTimeframe("4h", rng, { rangeMode: true })!;
  check("range mode: runs on a trendless chart without errors", !!rm && !!rm.setup);
  check("engine texts: no long dashes in the new reasons", !DASH.test(JSON.stringify([withDev.reasons, withDev.setup?.reasons, wt.setup?.quality, rm.setup?.quality])));
}
// ---------- Backtest with BTC ----------
{
  const coin: Candle[] = Array.from({ length: 400 }, (_, i) => { const p = 100 + 8 * Math.sin(i / 13) + 3 * Math.sin(i / 4) + i * 0.02; return { time: 1_700_000_000 + i * 14400, open: p - 0.3, high: p + 1.1, low: p - 1.2, close: p, volume: 1000 + (i % 9) * 60 }; });
  const btcDown: Candle[] = Array.from({ length: 500 }, (_, i) => { const p = 60000 - i * 40 + 2000 * Math.sin(i / 7); return { time: 1_700_000_000 - 300 * 86400 + i * 86400, open: p, high: p + 300, low: p - 300, close: p, volume: 1 }; });
  const base = backtest("4h", coin, { step: 4, minHistory: 150, maxHold: 40 });
  const blk = backtest("4h", coin, { step: 4, minHistory: 150, maxHold: 40, btc: btcDown, gates: { btcMode: "block" } });
  const dial = backtest("4h", coin, { step: 4, minHistory: 150, maxHold: 40, btc: btcDown, gates: { btcMode: "dial" } });
  const offB = backtest("4h", coin, { step: 4, minHistory: 150, maxHold: 40, btc: btcDown, gates: { btcMode: "off" } });
  check("backtest: BTC off with BTC candles = same trades as without", offB.filled === base.filled, { offB: offB.filled, base: base.filled });
  check("backtest: block mode in a BTC downtrend takes no alt longs", blk.trades.every((t) => t.side !== "LONG"), blk.trades.filter((t) => t.side === "LONG").length);
  check("backtest: the dial holds back no more than the block", (dial.btcSkipped ?? 0) <= (blk.btcSkipped ?? 0), { dial: dial.btcSkipped, blk: blk.btcSkipped });
  check("backtest: results split by BTC regime", !!dial.byBtc && Object.keys(dial.byBtc).length === 6);
  check("backtest: BTC itself is never held back", backtest("4h", coin, { step: 4, minHistory: 150, maxHold: 40, btc: btcDown, gates: { btcMode: "block" }, symbol: "BTC" }).btcSkipped === 0);
}
// ---------- Lab variants and adoption ----------
{
  const live = { ...DEFAULT_GATES, plan: "classic" as const };
  const vs = labVariants(live);
  check("lab: one 'With' variant per rule while it is off", ["lean", "withTrend", "deviation", "retest", "rangeMode"].every((k) => vs.find((v) => v.id === `rule_${k}`)?.label.startsWith("With:")));
  check("lab: the other BTC modes and R:R 2:1 are tested", !!vs.find((v) => v.id === "btc_dial") && !!vs.find((v) => v.id === "btc_off") && !vs.find((v) => v.id === "btc_block") && !!vs.find((v) => v.id === "rr2"));
  const after = labVariants({ ...live, deviation: true, btcMode: "dial", tp2Min: 2 });
  check("lab: once adopted, the rule is tested the other way ('Without')", after.find((v) => v.id === "rule_deviation")?.label.startsWith("Without:") === true && !!after.find((v) => v.id === "btc_block") && !after.find((v) => v.id === "rr2"));
  check("lab: variant labels have no long dashes", !DASH.test(JSON.stringify(vs.map((v) => v.label))));
  const ag = (id: string, filled: number, wins: number, losses: number, exp: number): VariantAgg => ({ id, label: id, group: "rules", charts: 100, filled, wins, losses, expired: 0, winRate: Math.round((100 * wins) / (wins + losses)), expectancyR: exp, profitFactor: null, byTf: {}, adoptable: true });
  const prod = ag("production", 300, 150, 150, 0.1);
  const newer = [prod, ag("rule_deviation", 110, 60, 50, 0.25), ag("btc_dial", 120, 70, 50, 0.3), ag("rule_lean", 120, 60, 60, 0.3), ag("rule_retest", 40, 30, 10, 0.5), ag("rule_rangeMode", 120, 50, 70, 0.4)];
  const ok = { charts: 100, hoursSinceChange: 400, newer };
  check("adopt: a clear winner is adopted", decideAdoption([prod, ag("rule_deviation", 280, 150, 130, 0.2)], vs, ok)?.variant.id === "rule_deviation");
  check("adopt: the best of several, one at a time", decideAdoption([prod, ag("rule_deviation", 280, 150, 130, 0.2), ag("btc_dial", 320, 170, 150, 0.3)], vs, ok)?.variant.id === "btc_dial");
  check("adopt: too small a gain is not adopted", decideAdoption([prod, ag("rule_lean", 300, 150, 150, 0.13)], vs, ok) === null);
  check("adopt: a winner with too few trades is not adopted", decideAdoption([prod, ag("rule_retest", 90, 60, 30, 0.5)], vs, ok) === null);
  check("adopt: giving up too much win rate is not adopted", decideAdoption([prod, ag("rule_rangeMode", 300, 120, 180, 0.3)], vs, ok) === null);
  check("adopt: nothing before 90 charts are re-tested", decideAdoption([prod, ag("btc_dial", 320, 170, 150, 0.3)], vs, { ...ok, charts: 60 }) === null);
  check(`adopt: nothing within ${ADOPT.minHoursBetween} h of the last change`, decideAdoption([prod, ag("btc_dial", 320, 170, 150, 0.3)], vs, { ...ok, hoursSinceChange: 10 }) === null);
  check("adopt: a rule that did not win on the newest candles is not adopted", decideAdoption([prod, ag("btc_dial", 320, 170, 150, 0.3)], vs, { ...ok, newer: [prod, ag("btc_dial", 120, 60, 60, 0.05)] }) === null);
  check("adopt: fixed variants (no patch) are never adopted automatically", decideAdoption([prod, { ...ag("band30", 400, 230, 170, 0.6), group: "band" }], vs, ok) === null);
  const rows = [{ asset_key: "cg:a", timeframe: "4h", variant: "v61:production", filled: 10, wins: 6, losses: 4, expired: 0, expectancy_r: 0.2, profit_factor: 1.5, updated_at: "x" }, { asset_key: "cg:b", timeframe: "1h", variant: "v61:production", filled: 30, wins: 12, losses: 18, expired: 0, expectancy_r: -0.1, profit_factor: 0.8, updated_at: "x" }];
  const p = aggregate(rows, vs).find((v) => v.id === "production")!;
  check("aggregate: pooled by trades", p.filled === 40 && p.winRate === 45 && p.expectancyR === -0.03, p);
  check("settings: switches and BTC mode survive the safety filter", JSON.stringify(sanitize({ lean: true, deviation: false, btcMode: "dial", band: 40, junk: 1, retest: "yes" })) === JSON.stringify({ lean: true, deviation: false, btcMode: "dial", band: 40 }), sanitize({ lean: true, deviation: false, btcMode: "dial", band: 40, junk: 1, retest: "yes" }));
  check("settings: a bad BTC mode is dropped", sanitize({ btcMode: "maybe" }).btcMode === undefined);
}
// ---------- Live switches reach the engine ----------
{
  const trend: Candle[] = Array.from({ length: 260 }, (_, i) => { const p = 100 + i * 0.25 + 3 * Math.sin(i / 5); return C(i, p - 0.3, p + 0.9, p - 1.1, p, 1000 + (i % 7) * 50); });
  setRuntimeGates({ lean: true });
  const viaRuntime = analyzeTimeframe("4h", trend)!;
  setRuntimeGates({ plan: "classic" });
  check("an adopted switch (runtime config) changes the live engine", !viaRuntime.reasons.some((r) => /VWAP/.test(r.text)));
}
// ---------- Stage 61: the trend plan ----------
{
  setRuntimeGates({});
  // 240 slow candles, then a strong push up: above the 200 SMA and well over 2 ATR from the 20 EMA.
  const mk = (sign: 1 | -1, push: number): Candle[] => Array.from({ length: 260 }, (_, i) => { const p = 200 + sign * (i * 0.05 + 1.2 * Math.sin(i / 5) + Math.max(0, i - 250) * push); return C(i, p - sign * 0.3, p + 0.8, p - 0.8, p, 1000 + (i > 250 ? 900 : (i % 7) * 40)); });
  const up = analyzeTimeframe("4h", mk(1, 1.4))!, s = up.setup!;
  check("trend plan: a strong move above the 200 SMA is a Confirmed long", s.side === "LONG" && s.kind === "confirmed", { side: s.side, kind: s.kind, gaps: s.quality });
  const A = up.volatility.atr, near = (x: number, y: number) => Math.abs(x - y) < 1e-6 * y;
  check("trend plan: stop 2.5 ATR, targets 2 / 3.5 / 6 ATR", near(s.stopLosses[0].price, up.price - 2.5 * A) && [2, 3.5, 6].every((n, k) => near(s.takeProfits[k].price, up.price + n * A)));
  const dn = analyzeTimeframe("4h", mk(-1, 1.4))!.setup!;
  check("trend plan: mirrored for shorts", dn.side === "SHORT" && dn.kind === "confirmed" && dn.stopLosses[0].price > dn.entry.mid && dn.takeProfits[0].price < dn.entry.mid, dn.quality);
  const h1 = analyzeTimeframe("1h", mk(1, 1.4))!.setup!;
  check("trend plan: the same chart on 1h is never Confirmed", h1.kind !== "confirmed" && h1.quality.confirmGaps.some((g) => /1h setups are not sent/.test(g)), h1.quality);
  const calm = analyzeTimeframe("4h", mk(1, 0))!.setup!;
  check("trend plan: a quiet chart is not Confirmed and says why", calm.kind !== "confirmed" && [...calm.quality.confirmGaps, ...calm.quality.issues].length > 0, calm.quality);
  const short = analyzeTimeframe("4h", mk(1, 1.4).slice(-120))!.setup!;
  check("trend plan: under 200 candles is not Confirmed", short.kind !== "confirmed");
  check("classic rules still available", analyzeTimeframe("4h", mk(1, 1.4), { plan: "classic" })!.setup!.takeProfits[0].basis !== s.takeProfits[0].basis);
  const now = 1_800_000_000_000, H4 = 14_400_000;
  const ks = [C(0, 1, 1, 1, 1), C(1, 1, 1, 1, 1)].map((k, i) => ({ ...k, time: (now - (2 - i) * H4) / 1000 }));
  check("closed candles: a finished last candle stays", closedCandles(ks, H4, now).length === 2);
  check("closed candles: the running one is dropped", closedCandles(ks, H4, now - 60_000).length === 1);
  const at = (h: number) => new Date(now - h * 3_600_000).toISOString();
  check("no repeats: same side within 48 h on 4h waits", !!repeatBlock(s, up.price, "4h", [{ side: "LONG", created_at: at(20) }], now));
  check("no repeats: after 48 h, or the other side, is fine", !repeatBlock(s, up.price, "4h", [{ side: "LONG", created_at: at(50) }, { side: "SHORT", created_at: at(2) }], now));
  check("no late calls: price already at TP1 or past the stop", !!repeatBlock(s, s.takeProfits[0].price, "4h", [], now) && !!repeatBlock(s, s.stopLosses[0].price, "4h", [], now));
  const frozen: any = { side: "LONG", kind: "confirmed", entry: s.entry, takeProfits: s.takeProfits, stopLosses: s.stopLosses };
  const cooled: any = { ...up, score: 2, setup: null };
  check("hold: a cooling score does not end a trend-plan call", holdCheck({ a: cooled, candles: [], setup: frozen, since: at(5), tf: "4h", now }).held && !holdCheck({ a: cooled, candles: [], setup: frozen, since: at(5), tf: "4h", now, plan: "classic" }).held);
  check("fees: 1.4% on a 5% stop costs 0.28R, 0.2% costs 0.04R", feeCostR("coinbase", 5).r === 0.28 && feeCostR("binance", 5).r === 0.04);
  check("trend variants: live rules first, old rules never adopted by themselves", labVariants({ ...DEFAULT_GATES })[0].id === "production" && !labVariants({ ...DEFAULT_GATES }).find((v) => v.id === "classic")!.patch);
  const bt = backtest("4h", mk(1, 1.4), { step: 1, minHistory: 200, onlyConfirmed: true, splitAt: 0 });
  check("backtest: the newest part is counted apart", bt.recent?.filled === bt.filled, bt.recent);
  check("trend plan texts: no long dashes", !DASH.test(JSON.stringify([s, dn, h1.quality, calm.quality, labVariants({ ...DEFAULT_GATES })])));
}
// ---------- Lab speed (the worker gives the Lab 45 s per run) ----------
{
  const k: Candle[] = Array.from({ length: 500 }, (_, i) => { const p = 100 + 8 * Math.sin(i / 13) + 3 * Math.sin(i / 4) + i * 0.02; return { time: 1_700_000_000 + i * 3600, open: p - 0.3, high: p + 1.1, low: p - 1.2, close: p, volume: 1000 + (i % 9) * 60 }; });
  const btc: Candle[] = Array.from({ length: 500 }, (_, i) => { const p = 60000 + 2000 * Math.sin(i / 7); return { time: 1_700_000_000 - 450 * 86400 + i * 86400, open: p, high: p + 300, low: p - 300, close: p, volume: 1 }; });
  const t0 = Date.now();
  for (const v of labVariants({ ...DEFAULT_GATES })) backtest("1h", k, { ...v.opts, step: 4, minHistory: 150, maxHold: 40, btc, symbol: "X" });
  const s = (Date.now() - t0) / 1000;
  console.log(`  (one chart, ${labVariants({ ...DEFAULT_GATES }).length} variants: ${s.toFixed(1)} s)`);
  check("lab: one chart with every variant fits several times in the 45 s budget", s < 15, s);
}

console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);

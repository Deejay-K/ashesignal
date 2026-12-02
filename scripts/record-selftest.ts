/* eslint-disable @typescript-eslint/no-explicit-any */
// Stage 59 offline tests: the past win rate shown under Telegram calls.
// Run: npx esbuild scripts/record-selftest.ts --bundle --platform=node --outfile=/tmp/record-test.cjs && node /tmp/record-test.cjs
import { recordFrom, recordLine, liveStats, MIN_BACKTEST } from "../src/lib/signal-record";
import { backtest, engineRecord } from "../src/lib/ta/backtest";
import { caption, type ConfirmedSignal } from "../src/lib/telegram-broadcast";
import { stockText } from "../src/lib/stocks/telegram";
import { queueRow } from "../src/lib/signal-queue";
import { NAV_GROUPS, ADVANCED, sectionsOf } from "../src/lib/nav";
import type { Candle } from "../src/lib/types";

let fails = 0, passes = 0;
const check = (name: string, ok: boolean, info?: unknown) => { console.log(`${ok ? "PASS" : "FAIL"} ${name}${!ok && info !== undefined ? " " + JSON.stringify(info) : ""}`); if (ok) passes++; else fails++; };
const DASH = /[–—]/;

// Backtest split by side
const candles: Candle[] = Array.from({ length: 700 }, (_, i) => { const p = 100 + Math.sin(i / 11) * 8 + Math.sin(i / 3.7) * 2 + i * 0.01; return { time: i * 3600, open: p - 0.3, high: p + 0.9, low: p - 1.1, close: p, volume: 1000 + (i % 17) * 40 }; });
const bt = backtest("1h", candles, { step: 5, minHistory: 120, maxHold: 40 });
check("backtest: long and short counts add up to all filled trades", bt.bySide.LONG.n + bt.bySide.SHORT.n === bt.filled, { l: bt.bySide.LONG.n, s: bt.bySide.SHORT.n, f: bt.filled });
const er = engineRecord("1h", candles)!;
check("engine record carries both sides", !!er.sides && er.sides.LONG.n + er.sides.SHORT.n === er.n);

// recordFrom / recordLine
const rec = recordFrom({ n: 20, winRate: 60, expectancyR: 0.3, sides: { LONG: { n: 12, winRate: 67, avgR: 0.42 }, SHORT: { n: 8, winRate: 50, avgR: 0.1 } } }, "SHORT", "4h")!;
check("record keeps only the call's side", rec.side?.n === 8 && rec.side?.winRate === 50 && rec.tf === "4h");
let line = recordLine("FIL", "SHORT", rec, { decided: 3, wins: 2, stops: 1, winRate: 67, avgR: 0.5 });
check("line: backtest side win rate with trades and avg R", line.includes("50% of past short signals on this 4h chart won (8 trades, +0.1R avg, engine backtest)"), line);
check("line: live calls with wins and stops", line.includes("live short calls on FIL: 2 won, 1 stopped (67% win rate)"), line);
line = recordLine("FIL", "LONG", recordFrom({ n: 3, winRate: 33, expectancyR: 0, sides: { LONG: { n: 2, winRate: 50, avgR: 0.1 }, SHORT: { n: 1, winRate: 0, avgR: -1 } } }, "LONG", "1h"), { decided: 0, wins: 0, stops: 0, winRate: null, avgR: null });
check(`line: fewer than ${MIN_BACKTEST} past signals says too few, and first live call`, /only 2 past long signals on this 1h chart, too few to grade/.test(line) && /first live long call on FIL/.test(line), line);
check("line: nothing known, no line", recordLine("FIL", "LONG", null, null) === "");
check("line: an expired live call is counted apart", recordLine("X", "LONG", null, { decided: 4, wins: 2, stops: 1, winRate: 67, avgR: 0.2 }).includes("2 won, 1 stopped, 1 expired"));
check("line: no long dashes", !DASH.test(line));
// liveStats grades like the Track record
const ls = liveStats([{ outcome: "tp1", r: 0.3 }, { outcome: "tp3", r: 2.1 }, { outcome: "stop", r: -1 }, { outcome: "no_fill", r: 0 }, { outcome: "expired", r: 0.1 }, { outcome: null, r: null }]);
check("live stats: wins TP1+, win rate = wins vs stops, no-fill and open ignored", ls.decided === 4 && ls.wins === 2 && ls.stops === 1 && ls.winRate === 67 && ls.avgR === 0.38, ls);

// Caption: the line sits after "Same bet" and before the copy block, and survives the length trim
function setup(side: "LONG" | "SHORT"): any {
  const s = side === "LONG" ? 1 : -1, mid = 0.5179, risk = 0.015;
  const tp = (k: number, label: string) => ({ label, price: mid + s * risk * k, rr: k, basis: "t", reliable: true });
  return { side, kind: "confirmed", quality: { tradeable: true, issues: [], confirmGaps: [] }, entry: { low: mid - 0.003, high: mid + 0.003, mid, type: "pullback" }, takeProfits: [tp(1.9, "TP1"), tp(3.33, "TP2"), tp(4.76, "TP3")], stopLosses: [{ label: "SL1", price: mid - s * risk, basis: "t", reliable: true, pctFromEntry: 3 }, { label: "SL2", price: mid - s * risk * 2, basis: "t", reliable: true, pctFromEntry: 6 }], riskRewardTp2: 3.33, leverage: { recommended: 4, maxSafe: 4, note: "" }, confidence: 81, style: "swing", holdingPeriod: "", holdingReason: "", invalidation: [], reasons: [], exitEarlyIf: [], takeProfitWhen: [] };
}
const sig: ConfirmedSignal = { coingeckoId: "filecoin", symbol: "FIL", name: "Filecoin", timeframe: "4h", price: 0.5179, setup: setup("SHORT"), qualifies: ["Score -52 (strongly bearish) is beyond the ±35 confirmation band."], record: rec, live: { decided: 3, wins: 2, stops: 1, winRate: 67, avgR: 0.5 } };
const cap = caption(sig, "binance", ["binance", "okx", "kraken", "coinbase"], false, ["CRO 1d", "XLM 1h", "LINK 4h", "PI 4h"]);
check("caption: win-rate line after the Same bet warning and before the block", cap.indexOf("Same bet") < cap.indexOf("Win rate, FIL SHORT") && cap.indexOf("Win rate, FIL SHORT") < cap.indexOf("<pre>"), cap);
check("caption: still under Telegram's 1024 caption limit", cap.length <= 1000, cap.length);
check("caption without a record has no line (old calls unchanged)", !caption({ ...sig, record: undefined, live: undefined }, "binance", ["binance"], false).includes("Win rate"));
// The ledger row stores the backtest record
const row = queueRow({ c: { id: "filecoin", symbol: "FIL", name: "Filecoin" }, tf: "4h", setup: setup("SHORT"), price: 0.5179, kind: "confirmed", qualifies: [], rank: 1, htfAligned: true, hourBucket: "2026-12-02T10", record: { n: 20, winRate: 60, expectancyR: 0.3, sides: { LONG: { n: 12, winRate: 67, avgR: 0.42 }, SHORT: { n: 8, winRate: 50, avgR: 0.1 } } } }) as any;
check("ledger row: payload.record holds the short side only", row.payload.record?.side?.n === 8 && row.payload.record?.tf === "4h");
// Stock calls show it too
const st = stockText({ market: "stock", binance: "TSLAUSDT", ticker: "TSLA", name: "Tesla", cls: "stock", venueMarket: "us", timeframe: "4h", price: 100, setup: setup("LONG"), qualifies: ["q"], source: "yahoo", session: "US market open", cryptoChoppy: false, cryptoHeadline: null, record: recordFrom({ n: 9, winRate: 55, expectancyR: 0.2, sides: { LONG: { n: 6, winRate: 66, avgR: 0.4 }, SHORT: { n: 3, winRate: 33, avgR: -0.2 } } }, "LONG", "4h"), live: null });
check("stock call: win-rate line", st.includes("Win rate, TSLA LONG") && st.includes("66% of past long signals"), st);

// Navigation
const trade = NAV_GROUPS.find((g) => g.id === "trade")!;
check("menu: calls come first (Discovery, Stocks, plan)", trade.items.slice(0, 3).map((i) => i.href).join(",") === "/opportunities,/stocks,/plan");
const more = NAV_GROUPS.find((g) => g.id === "tools")!;
check("menu: Track record leads the More menu", more.items[0].href === "/track-record");
check("menu: 4 rarely used pages folded under Advanced, last", sectionsOf(more).at(-1)?.title === ADVANCED && sectionsOf(more).at(-1)?.items.length === 4);
check("menu: every page still reachable (no page dropped)", NAV_GROUPS.flatMap((g) => g.items).length === 25 && new Set(NAV_GROUPS.flatMap((g) => g.items.map((i) => i.href))).size === 25, NAV_GROUPS.flatMap((g) => g.items).length);

console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);

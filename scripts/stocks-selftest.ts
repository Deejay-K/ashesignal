/* eslint-disable @typescript-eslint/no-explicit-any */
// Stage 57 offline tests for stock calls (no network, no database).
// Run: npx esbuild scripts/stocks-selftest.ts --bundle --platform=node --outfile=/tmp/stocks-test.cjs && node /tmp/stocks-test.cjs
import { BUILTIN, fromBinance, extraFromEnv, sessionOf, tabOf, isStockKey, binanceOf } from "../src/lib/stocks/instruments";
import { parseYahoo, parseBinanceKlines } from "../src/lib/stocks/data";
import { spyRegime, stockRegimeAllows, decideStock, stockQueueRow, type StockSignal } from "../src/lib/stocks/screen";
import { stockText, stockCopyText, stockKeyboard, stockLeverage } from "../src/lib/stocks/telegram";
import { detectRange } from "../src/lib/stocks/followups";
import { decideStockCall, type Recipient } from "../src/lib/delivery";
import { ledgerRecord, type LedgerRow } from "../src/lib/recap";
import { RELEASES } from "../src/lib/changelog";
import type { Candle } from "../src/lib/types";

let fails = 0, passes = 0;
const check = (name: string, ok: boolean, info?: unknown) => { console.log(`${ok ? "PASS" : "FAIL"} ${name}${!ok && info !== undefined ? " " + JSON.stringify(info) : ""}`); if (ok) passes++; else fails++; };
const DASH = /[–—]/;

// ---------- Instruments ----------
check("built-in list has 45 contracts, all unique", BUILTIN.length === 45 && new Set(BUILTIN.map((i) => i.binance)).size === 45, BUILTIN.length);
check("every built-in contract ends in USDT and has a chart symbol", BUILTIN.every((i) => i.binance.endsWith("USDT") && !!i.yahoo));
check("gold maps to GC=F in the commodities tab", (() => { const g = BUILTIN.find((i) => i.binance === "XAUUSDT")!; return g.yahoo === "GC=F" && tabOf(g) === "commodities" && g.ticker === "GOLD"; })());
check("USD/BRL is in the commodities and FX tab", tabOf(BUILTIN.find((i) => i.binance === "USDBRLUSDT")!) === "commodities");
check("SPY is an ETF in the stocks tab", (() => { const s = BUILTIN.find((i) => i.ticker === "SPY")!; return s.cls === "etf" && tabOf(s) === "stocks"; })());
check("live list: known contract keeps its market", fromBinance("TENCENTUSDT")?.yahoo === "0700.HK");
check("live list: pre-IPO contracts are skipped", fromBinance("OPENAIUSDT") === null && fromBinance("ANTHROPICUSDT") === null);
check("live list: Hong Kong quanto copy is skipped", fromBinance("HK0700USDT") === null);
check("live list: a new US ticker becomes a US stock", (() => { const i = fromBinance("MSFTUSDT", "MSFT"); return i?.ticker === "MSFT" && i.market === "us" && i.yahoo === "MSFT" && i.cls === "stock"; })());
check("live list: an ETF ticker is labelled ETF", fromBinance("IWMUSDT")?.cls === "etf");
check("live list: odd names are skipped rather than charted wrong", fromBinance("KODEX123ABCUSDT") === null);
check("extra symbols from the env", (() => { const x = extraFromEnv(" msft, AMDUSDT ,bad-one,"); return x.length === 2 && x[0].ticker === "MSFT" && x[1].ticker === "AMD"; })());
check("stock keys", isStockKey("stk:TSLAUSDT") && isStockKey("stock:TSLAUSDT") && !isStockKey("cg:bitcoin") && binanceOf("stock:TSLAUSDT") === "TSLAUSDT");

// ---------- Market hours (times in UTC; New York is UTC-5 in winter) ----------
const at = (iso: string) => Date.parse(iso);
check("US open: Tuesday 10:00 New York", sessionOf("us", at("2026-12-01T15:00:00Z")).open === true);
check("US closed: Tuesday 09:00 New York (pre-market)", (() => { const s = sessionOf("us", at("2026-12-01T14:00:00Z")); return !s.open && /pre-market/.test(s.label); })());
check("US closed: Saturday", sessionOf("us", at("2026-12-05T16:00:00Z")).open === false);
check("US Friday 15:00 New York: open but closing soon", (() => { const s = sessionOf("us", at("2026-12-04T20:00:00Z")); return s.open && s.closingSoon; })());
check("US Friday 10:00: not closing soon", sessionOf("us", at("2026-12-04T15:00:00Z")).closingSoon === false);
check("US summer time: 09:45 New York in July is open", sessionOf("us", at("2026-07-07T13:45:00Z")).open === true);
check("Gold: Sunday 19:00 New York is open", sessionOf("commodity", at("2026-12-07T00:00:00Z")).open === true);
check("Gold: Sunday 12:00 New York is closed", sessionOf("commodity", at("2026-12-06T17:00:00Z")).open === false);
check("Gold: daily pause 17:30 New York is closed", sessionOf("commodity", at("2026-12-01T22:30:00Z")).open === false);
check("Gold: Wednesday 03:00 New York is open", sessionOf("commodity", at("2026-12-02T08:00:00Z")).open === true);
check("Gold: Friday 17:30 New York is closed", sessionOf("commodity", at("2026-12-04T22:30:00Z")).open === false);
check("Hong Kong: lunch break 12:30 is closed", sessionOf("hk", at("2026-12-01T04:30:00Z")).open === false);
check("Hong Kong: 10:00 is open", sessionOf("hk", at("2026-12-01T02:00:00Z")).open === true);
check("Korea: 10:00 Seoul is open", sessionOf("kr", at("2026-12-01T01:00:00Z")).open === true);
check("Korea: 16:00 Seoul is closed", sessionOf("kr", at("2026-12-01T07:00:00Z")).open === false);

// ---------- Parsers ----------
const y = parseYahoo({ chart: { result: [{ timestamp: [100, 200, 300, 300, 400], indicators: { quote: [{ open: [1, null, 3, 3.1, 4], high: [1.2, 2, 3.3, 3.4, 4.1], low: [0.9, 2, 2.9, 3, 3.9], close: [1.1, 2, 3.2, 3.3, 4], volume: [0, 0, 0, 0, 0] }] } }] } } as any);
check("Yahoo: bars with a missing price are dropped", y.length === 3 && !y.some((c) => c.time === 200), y.map((c) => c.time));
check("Yahoo: a repeated live bar keeps the last copy", y.find((c) => c.time === 300)?.close === 3.3);
check("Yahoo: no volume at all becomes 1 (currencies)", y.every((c) => c.volume === 1));
check("Yahoo: high and low always contain open and close", y.every((c) => c.high >= Math.max(c.open, c.close) && c.low <= Math.min(c.open, c.close)));
check("Yahoo: an error answer gives no candles", parseYahoo({ chart: { result: null, error: { description: "No data found" } } } as any).length === 0);
const b = parseBinanceKlines([[1_700_000_000_000, "10", "11", "9", "10.5", "123"], [1_700_003_600_000, "10.5", "12", "10", "11", "50"]]);
check("Binance klines: seconds, numbers", b.length === 2 && b[0].time === 1_700_000_000 && b[1].close === 11 && b[0].volume === 123);

// ---------- US market gate ----------
const series = (n: number, f: (i: number) => number): Candle[] => Array.from({ length: n }, (_, i) => ({ time: i * 86400, open: f(i), high: f(i) * 1.01, low: f(i) * 0.99, close: f(i), volume: 1 }));
const down = spyRegime(series(260, (i) => 600 - i));
const up = spyRegime(series(260, (i) => 300 + i));
check("SPY falling: regime down", down.spy === "down");
check("SPY rising: regime up", up.spy === "up");
check("short history: no verdict", spyRegime(series(100, () => 1)).spy === null);
check("gate: US long blocked in a SPY downtrend", !stockRegimeAllows(down, { market: "us", ticker: "TSLA" }, "LONG").ok);
check("gate: US short allowed in a SPY downtrend", stockRegimeAllows(down, { market: "us", ticker: "TSLA" }, "SHORT").ok);
check("gate: gold long not affected by SPY", stockRegimeAllows(down, { market: "commodity", ticker: "GOLD" }, "LONG").ok);
check("gate: US long allowed in a SPY uptrend", stockRegimeAllows(up, { market: "us", ticker: "NVDA" }, "LONG").ok);

// ---------- decideStock (the market-hours gate on top of the Confirmed rules) ----------
function setup(side: "LONG" | "SHORT", mid: number, risk: number): any {
  const s = side === "LONG" ? 1 : -1;
  const tp = (k: number, label: string) => ({ label, price: mid + s * risk * k, rr: k, basis: "test", reliable: true });
  return { side, kind: "confirmed", quality: { tradeable: true, issues: [], confirmGaps: [] }, entry: { low: mid - risk * 0.1, high: mid + risk * 0.1, mid, type: "pullback" }, takeProfits: [tp(1, "TP1"), tp(2, "TP2"), tp(3, "TP3")], stopLosses: [{ label: "SL1", price: mid - s * risk, basis: "test", reliable: true, pctFromEntry: 3 }], riskRewardTp2: 2, leverage: { recommended: 8, maxSafe: 10, note: "" }, confidence: 78, style: "swing", holdingPeriod: "1-3 days", holdingReason: "", invalidation: [], reasons: ["test"], exitEarlyIf: [], takeProfitWhen: [] };
}
const fakeA = (side: "LONG" | "SHORT", price = 100): any => ({ timeframe: "4h", price, score: side === "LONG" ? 55 : -55, outlook: side === "LONG" ? "bullish" : "bearish", setup: setup(side, price, 3), breakout: { type: null, note: "" }, patterns: { confirmed: [], forming: [] }, trend: { direction: side === "LONG" ? "up" : "down", sma200: null }, volume: { ratio: 1.3, trend: "rising", note: "" }, momentum: { rsi: 60, macdCross: null, macdHist: 0 }, volatility: { atrPct: 0.02, regime: "normal" }, levels: [], reversalSigns: [], reasons: [], scenarios: [] });
const open = { open: true, label: "US market open", closingSoon: false };
const shut = { open: false, label: "US market closed", closingSoon: false };
const friday = { open: true, label: "US market open", closingSoon: true };
const NOW = at("2026-12-01T15:00:00Z");
const base = { htf: null, record: null, regime: { ok: true, reason: null }, candles: [] as Candle[], tf: "4h", now: NOW };
let d = decideStock({ ...base, a: fakeA("LONG"), before: null, session: open });
check("open market: a qualifying setup becomes a call and is promoted", d.category === "confirmed" && d.promote === true, d);
d = decideStock({ ...base, a: fakeA("LONG"), before: null, session: shut });
check("closed market: it waits as watching, not promoted", d.category === "watching" && !d.promote && /market is closed/.test(String((d.detail as any).watch?.[0]?.what)), d.category);
d = decideStock({ ...base, a: fakeA("LONG"), before: null, session: friday });
check("Friday afternoon: it waits (weekend gap)", d.category === "watching" && !d.promote && /weekend/.test(String((d.detail as any).watch?.[0]?.why)));
d = decideStock({ ...base, a: fakeA("LONG"), before: null, session: open, regime: { ok: false, reason: "SPY down" } });
check("SPY gate: a US long waits as watching", d.category === "watching" && !d.promote);
const before = { category: "confirmed", category_since: new Date(NOW - 3_600_000).toISOString(), detail: { setup: { ...setup("LONG", 100, 3), rr: 2 }, qualifies: ["held reason"] } };
d = decideStock({ ...base, a: fakeA("LONG", 101), before, session: shut });
check("an open call is kept while the market is closed (no flip-flop)", d.category === "confirmed" && !d.promote && d.frozen != null);
d = decideStock({ ...base, a: fakeA("LONG", 101), before, session: open });
check("an open call is not promoted again", d.category === "confirmed" && !d.promote);
d = decideStock({ ...base, a: fakeA("LONG", 96.5), before, session: open, candles: [{ time: Math.floor((NOW - 1_800_000) / 1000), open: 99, high: 99.5, low: 96.8, close: 96.9, volume: 1 }] });
check("a call whose stop was hit ends (watching, signal ended)", d.category !== "confirmed" && (d.detail as any).signal?.state === "ended" && (d.detail as any).signal?.end === "stop", d.category);

// ---------- Ledger row and messages ----------
const P: StockSignal = { market: "stock", binance: "TSLAUSDT", ticker: "TSLA", name: "Tesla", cls: "stock", venueMarket: "us", timeframe: "4h", price: 101, setup: setup("LONG", 100, 3), qualifies: ["Score +55 (bullish) is beyond the confirmation band."], source: "yahoo", session: "US market open", cryptoChoppy: true, cryptoHeadline: "Choppy: BTC has no daily trend; 48% of the top 100 up over 30 days." };
const row = stockQueueRow(P, { htfAligned: true, hourBucket: "2026-12-01T15" }) as any;
check("ledger row: kind stock, stk: key, stock: id, ticker as symbol", row.kind === "stock" && row.asset_key === "stk:TSLAUSDT" && row.coingecko_id === "stock:TSLAUSDT" && row.symbol === "TSLA" && row.dedupe_key.startsWith("stk:TSLAUSDT|4h|LONG|"));
const txt = stockText(P);
check("message names the Binance contract and the TradFi tab", txt.includes("TSLAUSDT") && /TradFi/.test(txt));
check("message carries the crypto-choppy line", /Crypto is choppy right now/.test(txt) && !/Choppy: Choppy/.test(txt));
check("message without choppy has no such line", !/choppy/i.test(stockText({ ...P, cryptoChoppy: false, cryptoHeadline: null })));
check("message warns about market hours and gaps", /outside market hours/.test(txt));
check("message is under Telegram's 4096 limit", txt.length < 4096, txt.length);
check("message and block have no long dashes", !DASH.test(txt) && !DASH.test(stockCopyText(P)));
check("leverage is capped at 5x", stockLeverage(P) === 5 && /Leverage: 5x at most/.test(stockCopyText(P)));
const kb = stockKeyboard(P).flat();
check("buttons: Size, Full card, Open on Binance (no crypto take buttons)", kb.some((k) => k.text.includes("Size")) && kb.some((k) => (k as any).callback_data === "stk:TSLAUSDT:4h") && kb.some((k) => (k as any).url === "https://www.binance.com/en/futures/TSLAUSDT") && !kb.some((k) => String((k as any).callback_data ?? "").startsWith("take:")));
check("callback data fits Telegram's 64 bytes", kb.every((k) => !(k as any).callback_data || Buffer.byteLength((k as any).callback_data) <= 64));

// ---------- Follow-ups from a price range ----------
const fu = { side: "LONG", entry_low: 99.7, entry_high: 100.3, sl1: 97, tp1: 103, tp2: 106, tp3: 109 };
let ev = detectRange(fu, 103.5, 99.8, 103.2);
check("range: zone and TP1 in one stretch", ev.map((e) => e.type).join(",") === "zone,tp1", ev.map((e) => e.type));
ev = detectRange(fu, 103.5, 96.5, 98);
check("range: stop first when both were touched (worst case), nothing after", ev.map((e) => e.type).join(",") === "zone,sl");
ev = detectRange({ ...fu, zone_at: "x", tp1_at: "x" }, 109.5, 104, 108);
check("range: TP2 and TP3 after TP1 was sent", ev.map((e) => e.type).join(",") === "tp2,tp3");
ev = detectRange({ ...fu, side: "SHORT", entry_low: 99.7, entry_high: 100.3, sl1: 103, tp1: 97, tp2: 94, tp3: 91 }, 100.1, 96.5, 96.8);
check("range: short reaches TP1 below", ev.map((e) => e.type).join(",") === "zone,tp1");
check("range: nothing when price stays away", detectRange({ ...fu, zone_at: "x" }, 101, 100.5, 100.8).length === 0);

// ---------- Sender decision ----------
const r = (o: Partial<Recipient>): Recipient => ({ id: "1", group: false, venue: "coinbase", spec: "off", specTfs: null, ...o });
check("sender: stock call to a member on Coinbase is not blocked by the exchange", decideStockCall(r({ stock: true }), { timeframe: "4h", side: "SHORT", confidence: 70 }) === null);
check("sender: the member's own filters still apply", decideStockCall(r({ stock: true, filters: { longsOnly: true } }), { timeframe: "4h", side: "SHORT", confidence: 70 })?.status === "filtered");

// ---------- Track record keeps stock calls apart ----------
const lr = (kind: string, outcome: string | null, rr: number | null): LedgerRow => ({ id: Math.random().toString(), kind, timeframe: "4h", symbol: "X", created_at: "2026-12-01T00:00:00Z", delivered: true, outcome, r: rr, exit_at: outcome ? "2026-12-02T00:00:00Z" : null });
const rec = ledgerRecord([lr("confirmed", "tp2", 1.2), lr("stock", "stop", -1), lr("stock", "tp1", 0.3)]);
check("track record: crypto headline excludes stock calls", rec.delivered.signals === 1 && rec.delivered.wins === 1 && rec.delivered.stops === 0);
check("track record: stock calls counted on their own", rec.stocks.signals === 2 && rec.stocks.stops === 1 && rec.stocks.wins === 1);

// ---------- Release notes ----------
check("release 57.2 is the newest and has no long dashes", RELEASES[0].version === "57.2" && !DASH.test(JSON.stringify(RELEASES[0])));

console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);

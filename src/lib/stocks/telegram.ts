// Stage 57 - how a stock call looks in Telegram: the message, its buttons and its images.

import { esc, type Keyboard } from "@/lib/telegram";
import { fmtUsd } from "@/lib/format";
import { CLASS_LABEL } from "./instruments";
import { recordLine } from "@/lib/signal-record";
import type { StockSignal } from "./screen";

const SITE = () => (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
const link = (path: string) => (SITE() ? `${SITE()}${path}` : undefined);
/** Stock futures carry gap risk the 24/7 crypto market does not: the leverage shown is capped at 5x. */
export const STOCK_MAX_LEV = 5;
export const stockLeverage = (p: StockSignal) => Math.max(1, Math.min(STOCK_MAX_LEV, Number(p.setup.leverage?.recommended ?? 1) || 1));
export const binanceFuturesUrl = (binance: string) => `https://www.binance.com/en/futures/${binance}`;
const icon = (p: StockSignal) => (p.cls === "commodity" ? "🛢" : p.cls === "fx" ? "💱" : "📈");

/** The copy-ready block (same vocabulary as a Confirmed Trade). */
export function stockCopyText(p: StockSignal): string {
  const s = p.setup;
  return [
    `${p.ticker} ${s.side} ${p.timeframe} - STOCK CALL - AsheSignal`,
    `Binance Futures (TradFi): ${p.binance}`,
    `Price at call: ${fmtUsd(p.price)}`,
    `Entry: ${fmtUsd(s.entry.low)} - ${fmtUsd(s.entry.high)}`,
    ...s.takeProfits.slice(0, 3).map((t) => `${t.label}: ${fmtUsd(t.price)} (${t.rr}R)`),
    ...s.stopLosses.map((t) => `${t.label}: ${fmtUsd(t.price)}`),
    `R:R to TP2: ${s.riskRewardTp2}R - Setup score: ${s.confidence}/100 (how many checks lined up, not a win chance)`,
    `Leverage: ${stockLeverage(p)}x at most (stock futures can gap when the market is closed)`,
    `Size: risk 1% of account between entry and SL1`,
    `Plan: limit order in the zone, stop attached, take 30/30/40 at TP1/2/3, stop to break-even after TP1`,
  ].join("\n");
}

export function stockText(p: StockSignal): string {
  const s = p.setup;
  const head = `${icon(p)} <b>NEW STOCK CALL</b> (${esc(CLASS_LABEL[p.cls])})\n<b>${esc(p.ticker)}</b> ${esc(p.name !== p.ticker ? `(${p.name}) ` : "")}${s.side === "LONG" ? "🟢 LONG" : "🔴 SHORT"} ${esc(p.timeframe)} · score ${s.confidence}/100 · ${s.riskRewardTp2}R\nTrade it on Binance Futures, TradFi tab: <code>${esc(p.binance)}</code>`;
  const chop = p.cryptoChoppy ? `\n🌊 <b>Crypto is choppy right now</b>${p.cryptoHeadline ? ` (${esc(p.cryptoHeadline.replace(/^Choppy: /, "").replace(/\.\s*$/, ""))})` : ""}. Stocks are where the cleaner setups are today.` : "";
  const why = p.qualifies[0] ? `\n${esc(p.qualifies[0])}` : "";
  const rec = recordLine(p.ticker, s.side, p.record, p.live);
  const pre = `\n<pre>${esc(stockCopyText(p))}</pre>`;
  const hours = `\n🕐 ${esc(p.session)}. The contract trades 24/7, but outside market hours its price can jump at the next open: keep the stop on, and size for a gap.`;
  const data = p.source === "yahoo" ? "\nLevels are read from the real market's chart (the contract follows it while the market is open)." : "";
  return `${head}${chop}${why}${rec}${pre}${hours}${data}\nLong-press the block to copy. Manual trading only. Not financial advice.`;
}

export function stockKeyboard(p: StockSignal): Keyboard {
  const s = p.setup;
  const base = p.binance.replace(/USDT$/, "");
  const guide = link(`/guide?${new URLSearchParams({ venue: "binance", market: "perp", side: s.side, entry: String(s.entry.mid), entryLow: String(s.entry.low), entryHigh: String(s.entry.high), stop: String(s.stopLosses[0].price), tp1: String(s.takeProfits[0]?.price ?? ""), tp2: String(s.takeProfits[1]?.price ?? ""), tp3: String(s.takeProfits[2]?.price ?? ""), symbol: base, leverage: String(stockLeverage(p)) })}`);
  const kb: Keyboard = [[{ text: "📐 Size", callback_data: `size:${s.entry.mid}:${s.stopLosses[0].price}` }, { text: "🔎 Full card", callback_data: `stk:${p.binance}:${p.timeframe}` }]];
  const row: Keyboard[number] = [];
  if (guide) row.push({ text: "📖 How to place it", url: guide });
  row.push({ text: "↗ Open on Binance", url: binanceFuturesUrl(p.binance) });
  kb.push(row);
  if (link("/")) kb.push([{ text: "🌐 Live chart", url: link(`/stocks/${p.binance}?tf=${p.timeframe}`)! }, { text: "📈 All stock calls", url: link(`/stocks`)! }]);
  return kb;
}

/** Chart and share-card image links for a stock call. */
export function stockMedia(p: StockSignal): { chart?: string; og?: string } {
  const s = p.setup;
  const lv = { entryLow: String(s.entry.low), entryHigh: String(s.entry.high), tp1: String(s.takeProfits[0]?.price ?? ""), tp2: String(s.takeProfits[1]?.price ?? ""), tp3: String(s.takeProfits[2]?.price ?? ""), sl1: String(s.stopLosses[0].price) };
  return {
    chart: link(`/api/chart?${new URLSearchParams({ market: "stock", contract: p.binance, symbol: p.ticker, tf: p.timeframe, side: s.side, ...lv, sl2: String(s.stopLosses[1]?.price ?? "") })}`),
    og: link(`/api/og?${new URLSearchParams({ symbol: p.ticker, tf: p.timeframe, side: s.side, kind: "stock call", ...lv, sl2: String(s.stopLosses[1]?.price ?? s.stopLosses[0].price), rr: String(s.riskRewardTp2), lev: String(stockLeverage(p)), conf: String(s.confidence), style: s.style, theme: "foundry" })}`),
  };
}

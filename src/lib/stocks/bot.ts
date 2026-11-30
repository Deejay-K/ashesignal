/* eslint-disable @typescript-eslint/no-explicit-any */
// Stage 57 - the bot's Stocks screen: the on/off switch for stock calls (per member in a private chat, per group in a
// group), the calls that are live right now, and a full card for each one. Everything works with buttons.

import type { SupabaseClient } from "@supabase/supabase-js";
import { tgSend, tgPhoto, fetchImage, esc, type Keyboard } from "@/lib/telegram";
import { marketRegime } from "@/lib/market/regime";
import { thaw, type FrozenSetup } from "@/lib/market/signal-state";
import { safe } from "@/lib/fetch";
import { fmtUsd } from "@/lib/format";
import { stockText, stockKeyboard, stockMedia } from "./telegram";
import type { StockSignal } from "./screen";

export interface StockChat { sb: SupabaseClient; chatId: string; tgUserId: string; userId: string | null; venue: string; isGroup: boolean; firstName?: string }

const SITE = () => (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
const link = (p: string) => (SITE() ? `${SITE()}${p}` : undefined);
const who = (c: StockChat) => (c.isGroup && c.firstName ? `${esc(c.firstName)}: ` : "");
const DB_MSG = "Stock calls need one database update: run supabase/stage57.sql once in Supabase, then try again.";

/** /stocks: switch stock calls on or off and see the live calls. */
export async function stocksScreen(c: StockChat, arg: string): Promise<unknown> {
  const table = c.isGroup ? "telegram_chats" : "telegram_users";
  const keyCol = c.isGroup ? "chat_id" : "tg_user_id";
  const keyVal = c.isGroup ? c.chatId : c.tgUserId;
  const want = /^(on|yes|1|start)$/i.test(arg.trim()) ? true : /^(off|no|0|stop|mute)$/i.test(arg.trim()) ? false : null;
  if (want != null) {
    const row: Record<string, unknown> = c.isGroup ? { chat_id: c.chatId, stock_alerts: want, updated_at: new Date().toISOString() } : { tg_user_id: c.tgUserId, user_id: c.userId, venue: c.venue, stock_alerts: want, updated_at: new Date().toISOString() };
    const { error } = await c.sb.from(table).upsert(row);
    if (error) return tgSend(c.chatId, DB_MSG);
  }
  const { data, error } = await c.sb.from(table).select("stock_alerts, broadcast").eq(keyCol, keyVal).maybeSingle();
  if (error) return tgSend(c.chatId, DB_MSG);
  const on = data?.stock_alerts === true;
  const sigOff = data?.broadcast === false;
  const [{ data: calls }, reg] = await Promise.all([
    c.sb.from("stock_metrics").select("binance_symbol, symbol, timeframe, setup_side, setup_confidence, setup_rr, price, tab, category_since").eq("category", "confirmed").order("category_since", { ascending: false }).limit(10),
    safe(marketRegime()),
  ]);
  const choppy = reg.ok && reg.data?.label === "choppy";
  const list = (calls ?? []).map((r: any) => `${r.tab === "commodities" ? "🛢" : "📈"} <b>${esc(r.symbol)}</b> ${r.setup_side} ${esc(r.timeframe)} · ${fmtUsd(Number(r.price))} · score ${r.setup_confidence ?? "?"} · ${r.setup_rr ?? "?"}R`);
  const scope = c.isGroup ? "this group" : "you";
  const kb: Keyboard = [[{ text: on ? "🔕 Turn off" : "🔔 Turn on", callback_data: `stocks:${on ? "off" : "on"}` }, ...(link("/") ? [{ text: "🌐 Stocks page", url: link("/stocks")! }] : [])]];
  for (let i = 0; i < Math.min(list.length, 8); i += 2) kb.push((calls ?? []).slice(i, i + 2).map((r: any) => ({ text: `${r.symbol} ${r.setup_side} ${r.timeframe}`, callback_data: `stk:${r.binance_symbol}:${r.timeframe}` })));
  kb.push([{ text: "📣 Crypto signals", callback_data: "signals" }, { text: "Menu", callback_data: "menu" }]);
  const head = `${who(c)}<b>📈 Stock calls for ${scope}: ${on ? "ON" : "OFF"}</b>\nCalls on Binance's stock, ETF, gold, oil and currency futures (Binance Futures, TradFi tab), with the same strict rules as Confirmed Trades. New calls only while the real market is open. ${on ? "Each new call arrives here with its chart, the copy-ready block and follow-ups (entry zone, TP1 to TP3, stop, cancelled)." : "Off by default: tap Turn on to get them."}${on && sigOff ? `\n\n⚠️ Signals are off for ${scope}, so stock calls are paused too. Turn signals on first (📣 Crypto signals, then Turn on).` : ""}`;
  const chop = choppy ? `\n\n🌊 <b>Crypto is choppy right now.</b> Stocks are where the cleaner setups are today.` : "";
  const body = list.length ? `\n\n<b>Live calls</b>\n${list.slice(0, 8).join("\n")}` : "\n\nNo live stock calls right now. The screener checks every contract about every 30 minutes.";
  return tgSend(c.chatId, `${head}${chop}${body}\n\nBinance stock futures may not be available in your country. Manual trading only. Not financial advice.`, { html: true, keyboard: kb });
}

/** The full card for one contract and timeframe: chart, levels and buttons, or why it is not a call right now. */
export async function stockCardBot(c: StockChat, binance: string, tf: string): Promise<unknown> {
  const { data: r, error } = await c.sb.from("stock_metrics").select("*").eq("asset_key", `stk:${String(binance).toUpperCase()}`).eq("timeframe", tf || "4h").maybeSingle();
  if (error) return tgSend(c.chatId, DB_MSG);
  if (!r) return tgSend(c.chatId, "Not scanned yet. Try again in a few minutes.", { keyboard: [[{ text: "📈 Stocks", callback_data: "stocks" }]] });
  const frozen = r.detail?.setup as FrozenSetup | null;
  if (r.category === "confirmed" && frozen) {
    const p: StockSignal = { market: "stock", binance: r.binance_symbol, ticker: r.symbol, name: r.name ?? r.symbol, cls: r.asset_class, venueMarket: r.market, timeframe: r.timeframe, price: Number(r.price), setup: thaw(frozen), qualifies: r.detail?.qualifies ?? [], source: r.source ?? "yahoo", session: r.session_label ?? "", cryptoChoppy: false, cryptoHeadline: null };
    const chartUrl = stockMedia(p).chart;
    const img = chartUrl ? await fetchImage(chartUrl) : null;
    if (img) await tgPhoto(c.chatId, img, `<b>${esc(p.ticker)} ${p.setup.side} ${esc(p.timeframe)}</b> · stock call · score ${p.setup.confidence}/100`);
    return tgSend(c.chatId, stockText(p).replace("NEW STOCK CALL", "STOCK CALL"), { html: true, keyboard: [...stockKeyboard(p).map((row) => row.filter((b) => !String((b as { callback_data?: string }).callback_data ?? "").startsWith("stk:"))).filter((row) => row.length), [{ text: "⬅️ Back to stock calls", callback_data: "stocks" }]] });
  }
  const why = r.detail?.watch?.[0] ? `${r.detail.watch[0].what}: ${r.detail.watch[0].why}` : (r.watch_reasons?.[0] ?? "No setup the engine would trade.");
  return tgSend(c.chatId, `<b>${esc(r.symbol)} ${esc(r.timeframe)}</b> (${esc(r.binance_symbol)}): ${r.category === "watching" ? "watching, not a call" : "no call"}\nPrice ${fmtUsd(Number(r.price))} · ${esc(r.outlook)} · score ${Number(r.score) > 0 ? "+" : ""}${Math.round(Number(r.score))}\n${esc(why)}\n<i>${esc(r.session_label ?? "")}</i>`, { html: true, keyboard: [[{ text: "↗ Binance", url: `https://www.binance.com/en/futures/${r.binance_symbol}` }, { text: "📈 Stocks", callback_data: "stocks" }]] });
}

/* eslint-disable @typescript-eslint/no-explicit-any */
// Stage 57 - follow-ups for stock calls: entry zone, TP1, TP2, TP3, stop, cancelled. Same messages and rules as the
// Confirmed Trade follow-ups, sent to exactly the people who received the call. Prices come from the stock chart
// (every candle since the last check, so a wick to the stop between two checks is not missed).

import type { SupabaseClient } from "@supabase/supabase-js";
import { tgSendDetailed, tgPhoto, fetchImage, esc, type Keyboard } from "@/lib/telegram";
import { loadRecipients } from "@/lib/telegram-broadcast";
import { selectIn } from "@/lib/db-pages";
import { endedState, message, type FollowEvent } from "@/lib/followups";
import { binanceOf, BUILTIN, fromBinance, type Instrument } from "./instruments";
import { stockCandles, stockInstruments } from "./data";

const SITE = () => (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
const link = (p: string) => (SITE() ? `${SITE()}${p}` : undefined);
const MAX_AGE_DAYS = 10;
const STALE_MS = 6 * 3_600_000;

/** Pure: which events a range of prices since the last check triggers. The stop is checked first (worst case). */
export function detectRange(row: any, hi: number, lo: number, last: number): FollowEvent[] {
  const out: FollowEvent[] = [];
  const long = row.side === "LONG";
  const n = (x: unknown) => (x == null ? null : Number(x));
  const sl = n(row.sl1), t1 = n(row.tp1), t2 = n(row.tp2), t3 = n(row.tp3);
  if (!row.zone_at && hi >= Number(row.entry_low) && lo <= Number(row.entry_high)) out.push({ type: "zone", row, price: last });
  if (!row.sl_at && sl != null && (long ? lo <= sl : hi >= sl)) { out.push({ type: "sl", row, price: last, byWick: long ? last > sl : last < sl }); return out; }
  const reached = (lvl: number | null) => lvl != null && (long ? hi >= lvl : lo <= lvl);
  if (!row.tp1_at && reached(t1)) out.push({ type: "tp1", row, price: last, byWick: long ? last < t1! : last > t1! });
  if (!row.tp2_at && reached(t2)) out.push({ type: "tp2", row, price: last });
  if (!row.tp3_at && reached(t3)) out.push({ type: "tp3", row, price: last });
  return out;
}

const stockWords = (t: string) => t.replace(/Confirmed Trade/g, "Stock call");

export async function runStockFollowups(sb: SupabaseClient, budgetMs = 20_000, candles: typeof stockCandles = stockCandles): Promise<{ checked: number; events: number; sent: number }> {
  const started = Date.now();
  const { data: rows, error } = await sb.from("signal_followups").select("*").is("closed_at", null).like("asset_key", "stk:%").order("emitted_at", { ascending: true }).limit(100);
  if (error || !rows?.length) return { checked: 0, events: 0, sent: 0 };
  const { list } = await stockInstruments();
  const instOf = (b: string): Instrument | null => list.find((i) => i.binance === b) ?? BUILTIN.find((i) => i.binance === b) ?? fromBinance(b);
  const keys = [...new Set(rows.map((r: any) => r.asset_key as string))];
  const { data: metrics } = await sb.from("stock_metrics").select("asset_key, timeframe, category, category_since, detail").in("asset_key", keys);
  const metricOf = new Map((metrics ?? []).map((m: any) => [`${m.asset_key}|${m.timeframe}`, m]));
  const canJudge = !!metrics;
  const events: FollowEvent[] = [];
  const kCache = new Map<string, Awaited<ReturnType<typeof stockCandles>>>();
  for (const r of rows) {
    if (Date.now() - started > budgetMs / 2) break;
    const inst = instOf(binanceOf(r.asset_key));
    if (!inst) continue;
    if (!kCache.has(inst.binance)) kCache.set(inst.binance, await candles(inst, "1h", 120).catch(() => ({ candles: [], source: "none" as const })));
    const k = kCache.get(inst.binance)!.candles;
    // Candles since the last check (or since the call), including the one that was still forming at that time.
    const fromSec = Math.floor(Date.parse(r.last_checked_at ?? r.emitted_at) / 1000) - 3600;
    const recent = k.filter((c) => c.time >= fromSec);
    const last = k.length ? k[k.length - 1].close : null;
    const found = recent.length && last != null ? detectRange(r, Math.max(...recent.map((c) => c.high)), Math.min(...recent.map((c) => c.low)), last) : [];
    events.push(...found);
    const closing = found.some((e) => e.type === "sl" || e.type === "tp3");
    if (canJudge && !r.lost_at && !r.sl_at && !closing) {
      const m = metricOf.get(`${r.asset_key}|${r.timeframe}`);
      const ended = m ? endedState(r, m) : null; // no row yet = not scanned since; never guess
      const endedAt = Date.parse(m?.detail?.signal?.at ?? "") || Date.now();
      if (ended && ended.end !== "stop" && ended.end !== "tp1") {
        events.push(Date.now() - endedAt > STALE_MS ? { type: "lost", row: r, price: null, end: "silent" } : { type: "lost", row: r, price: last, end: ended.end, reason: ended.reason });
      }
    }
    if (Date.now() - Date.parse(r.emitted_at) > MAX_AGE_DAYS * 86_400_000) events.push({ type: "expired", row: r, price: last });
    await sb.from("signal_followups").update({ last_price: last, last_checked_at: new Date().toISOString() }).eq("id", r.id);
  }
  if (!events.length) return { checked: rows.length, events: 0, sent: 0 };

  const recipients = await loadRecipients(sb);
  const on = new Set(recipients.map((x) => x.chatId));
  const sigIds = [...new Set(events.map((e) => e.row.signal_id as string | null).filter((x): x is string => !!x))];
  let got: any[];
  try { got = await selectIn<any>(sigIds, (ch, a, b) => sb.from("signal_deliveries").select("id, signal_id, recipient").eq("status", "sent").in("signal_id", ch).order("id", { ascending: true }).range(a, b)); }
  catch (e) { console.error(`[stock followups] recipient lookup failed, will retry: ${(e as Error).message}`); return { checked: rows.length, events: events.length, sent: 0 }; }
  const deliveredTo = new Map<string, Set<string>>();
  for (const d of got) (deliveredTo.get(d.signal_id) ?? deliveredTo.set(d.signal_id, new Set()).get(d.signal_id)!).add(String(d.recipient));

  let sent = 0;
  for (const e of events) {
    if (Date.now() - started > budgetMs) break;
    const r = e.row;
    if (e.type === "lost" && e.end === "silent") { await sb.from("signal_followups").update({ lost_at: new Date().toISOString(), ...(r.zone_at ? {} : { closed_at: new Date().toISOString() }) }).eq("id", r.id); continue; }
    const m = message(e);
    const text = stockWords(m.text);
    const patch: Record<string, unknown> = { [`${e.type === "expired" ? "closed" : e.type}_at`]: new Date().toISOString() };
    if (m.close) patch.closed_at = new Date().toISOString();
    await sb.from("signal_followups").update(patch).eq("id", r.id);
    const b = binanceOf(r.asset_key);
    const kb: Keyboard = [[{ text: "🔎 Full card", callback_data: `stk:${b}:${r.timeframe}` }, { text: "↗ Binance", url: `https://www.binance.com/en/futures/${b}` }, ...(link("/") ? [{ text: "🌐 Chart", url: link(`/stocks/${b}?tf=${r.timeframe}`)! }] : [])]];
    let card: Blob | string | null = null;
    if ((e.type === "tp2" || e.type === "tp3") && link("/")) {
      const lvl = e.type === "tp2" ? r.tp2 : r.tp3;
      card = await fetchImage(link(`/api/result-card?${new URLSearchParams({ symbol: r.symbol, tf: r.timeframe, side: r.side, entry: String((Number(r.entry_low) + Number(r.entry_high)) / 2), exit: String(lvl), sl: String(r.sl1 ?? ""), level: e.type.toUpperCase(), hours: String((Date.now() - Date.parse(r.emitted_at)) / 3_600_000) })}`)!);
    }
    const targets = [...(deliveredTo.get(r.signal_id) ?? [])].filter((id) => on.has(id));
    const log: Record<string, unknown>[] = [];
    for (const chat of targets) {
      if (card) {
        const id = await tgPhoto(chat, card, text.length <= 1000 ? text : text.slice(0, 990), kb);
        if (id) { card = id; sent++; log.push({ followup_id: r.id, signal_id: r.signal_id ?? null, event: e.type, recipient: chat, status: "sent", reason: "Sent with result card" }); continue; }
      }
      const res = await tgSendDetailed(chat, text, { html: true, keyboard: kb });
      if (res.ok) sent++;
      log.push({ followup_id: r.id, signal_id: r.signal_id ?? null, event: e.type, recipient: chat, status: res.ok ? "sent" : "failed", reason: res.ok ? "Sent" : `Telegram: ${(res.error ?? "unknown error").slice(0, 250)}` });
      await new Promise((ok) => setTimeout(ok, 50));
    }
    if (log.length) {
      const { error: le } = await sb.from("followup_messages").insert(log);
      if (le) console.error(`[stock followups] could not log ${log.length} ${e.type} message(s) for ${esc(r.symbol)}: ${le.message}`);
    }
  }
  return { checked: rows.length, events: events.length, sent };
}

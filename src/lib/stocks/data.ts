/* eslint-disable @typescript-eslint/no-explicit-any */
// Stage 57 - chart data for Binance's stock, ETF, commodity and currency futures.
//
// Order of sources for every chart:
//   1. Binance USDT-M futures (fapi), the exact contract members trade. Binance refuses requests from US servers
//      (HTTP 451), and Vercel and GitHub Actions run in the US, so this usually only works with BINANCE_FAPI_BASE set
//      to a relay you run outside the US. A refusal is remembered for 6 hours so it costs one request, not hundreds.
//   2. Yahoo Finance, the real market behind the contract (TSLA on Nasdaq, gold futures, ...). Free, no key. Its
//      candles only exist while that market is open; Binance's contract also trades on weekends but follows the same
//      price while the market is open, which is when new calls are made (see sessionOf).
// The status page shows which source answered last, so it is never a guess.

import { fetchJson, ProviderError } from "@/lib/fetch";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { resample } from "@/lib/ta/resample";
import { TF_MS, type Candle } from "@/lib/types";
import { BUILTIN, extraFromEnv, fromBinance, type Instrument } from "./instruments";

export type StockTf = "1h" | "4h" | "1d";
export interface StockCandles { candles: Candle[]; source: "binance" | "yahoo" | "none"; note?: string }

const BINANCE_BASE = () => (process.env.BINANCE_FAPI_BASE || "https://fapi.binance.com").replace(/\/$/, "");
const UA = { "user-agent": "Mozilla/5.0 (compatible; AsheSignal/1.0)", accept: "application/json" };
const BLOCK_KEY = "stocks:binance";
const LIST_KEY = "stocks:instruments";
export const HEALTH_KEY = "stocks:health";

let blockedUntil = 0;
let blockChecked = 0;

async function readCache(key: string): Promise<{ value: any; at: number } | null> {
  const sb = supabaseAdmin();
  if (!sb) return null;
  const { data, error } = await sb.from("api_cache").select("value, fetched_at").eq("key", key).maybeSingle();
  return error || !data ? null : { value: data.value, at: Date.parse(data.fetched_at) };
}
async function writeCache(key: string, value: unknown): Promise<void> {
  const sb = supabaseAdmin();
  if (!sb) return;
  await sb.from("api_cache").upsert({ key, value, fetched_at: new Date().toISOString() }).then(() => null, () => null);
}

/** True while Binance is known to refuse this server (shared across steps through api_cache). */
export async function binanceBlocked(now = Date.now()): Promise<boolean> {
  if (now < blockedUntil) return true;
  if (now - blockChecked < 60_000) return false;
  blockChecked = now;
  const row = await readCache(BLOCK_KEY);
  const until = Number(row?.value?.until ?? 0);
  if (until > now) { blockedUntil = until; return true; }
  return false;
}
async function markBlocked(status: number | null, now = Date.now()): Promise<void> {
  blockedUntil = now + 6 * 3_600_000;
  await writeCache(BLOCK_KEY, { until: blockedUntil, status, base: BINANCE_BASE().replace(/^https?:\/\//, "") });
}
const refused = (e: unknown) => e instanceof ProviderError && (e.status === 451 || e.status === 403);

async function binanceJson<T>(path: string, ttl: number): Promise<T> {
  if (await binanceBlocked()) throw new ProviderError("binance-futures", 451, "Binance refuses this server's region (remembered for 6 h)");
  try {
    return await fetchJson<T>(`${BINANCE_BASE()}${path}`, { provider: "binance-futures", ttl, retries: 0, timeoutMs: 8_000 });
  } catch (e) {
    if (refused(e)) await markBlocked((e as ProviderError).status);
    throw e;
  }
}

// ---------- Instrument list ----------

let listMem: { at: number; list: Instrument[]; source: string } | null = null;

/** Every contract the screener follows. Live from Binance when reachable (refreshed daily), else the built-in list. */
export async function stockInstruments(): Promise<{ list: Instrument[]; source: "binance" | "built-in" }> {
  const now = Date.now();
  const extra = extraFromEnv();
  const merge = (base: Instrument[]) => { const seen = new Set(base.map((i) => i.binance)); return [...base, ...extra.filter((i) => !seen.has(i.binance))]; };
  if (listMem && now - listMem.at < 3_600_000) return { list: merge(listMem.list), source: listMem.source as "binance" | "built-in" };
  const saved = await readCache(LIST_KEY);
  if (saved && now - saved.at < 86_400_000 && Array.isArray(saved.value?.list) && saved.value.list.length) {
    listMem = { at: now, list: saved.value.list, source: "binance" };
    return { list: merge(saved.value.list), source: "binance" };
  }
  try {
    const info = await binanceJson<{ symbols: { symbol: string; baseAsset?: string; contractType?: string; status?: string }[] }>("/fapi/v1/exchangeInfo", 3_600_000);
    const live = info.symbols.filter((s) => s.contractType === "TRADIFI_PERPETUAL" && (s.status ?? "TRADING") === "TRADING").map((s) => fromBinance(s.symbol, s.baseAsset)).filter((x): x is Instrument => !!x);
    if (live.length >= 5) {
      await writeCache(LIST_KEY, { list: live });
      listMem = { at: now, list: live, source: "binance" };
      return { list: merge(live), source: "binance" };
    }
  } catch { /* the built-in list below */ }
  // A saved live list older than a day still beats the built-in one (it has every contract).
  if (saved && Array.isArray(saved.value?.list) && saved.value.list.length) { listMem = { at: now, list: saved.value.list, source: "binance" }; return { list: merge(saved.value.list), source: "binance" }; }
  listMem = { at: now, list: BUILTIN, source: "built-in" };
  return { list: merge(BUILTIN), source: "built-in" };
}

// ---------- Candles ----------

/** Binance kline arrays: [openTime ms, open, high, low, close, volume, ...]. */
export function parseBinanceKlines(rows: unknown[][]): Candle[] {
  return rows.map((r) => ({ time: Math.floor(Number(r[0]) / 1000), open: +r[1]!, high: +r[2]!, low: +r[3]!, close: +r[4]!, volume: +r[5]! }))
    .filter((c) => Number.isFinite(c.close) && c.close > 0);
}

interface YahooChart { chart: { result?: { timestamp?: number[]; indicators: { quote: { open: (number | null)[]; high: (number | null)[]; low: (number | null)[]; close: (number | null)[]; volume: (number | null)[] }[] } }[] | null; error?: { description?: string } | null } }

/** Yahoo chart JSON to candles. Bars with a missing price are dropped; a market with no volume (currencies) gets 1s. */
export function parseYahoo(j: YahooChart): Candle[] {
  const r = j?.chart?.result?.[0];
  const ts = r?.timestamp ?? [];
  const q = r?.indicators?.quote?.[0];
  if (!q) return [];
  const out: Candle[] = [];
  for (let i = 0; i < ts.length; i++) {
    const o = q.open[i], h = q.high[i], l = q.low[i], c = q.close[i];
    if (o == null || h == null || l == null || c == null || !(c > 0)) continue;
    out.push({ time: ts[i], open: o, high: Math.max(h, o, c), low: Math.min(l, o, c), close: c, volume: q.volume[i] ?? 0 });
  }
  // Volume indicators divide by the average volume: a market that reports none would read as "no volume" forever.
  if (out.length && out.every((c) => !c.volume)) for (const c of out) c.volume = 1;
  // Yahoo sometimes repeats the live bar with the same timestamp; keep the last copy.
  const dedup = new Map<number, Candle>();
  for (const c of out) dedup.set(c.time, c);
  return [...dedup.values()].sort((a, b) => a.time - b.time);
}

async function yahoo(symbol: string, tf: StockTf): Promise<Candle[]> {
  const interval = tf === "1d" ? "1d" : "60m";
  const range = tf === "1d" ? "2y" : "1y";
  const path = `/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${interval}&range=${range}&includePrePost=false`;
  let lastErr: unknown = null;
  // STOCK_YAHOO_BASE: tests point this at a local fake; leave it unset in production.
  const bases = process.env.STOCK_YAHOO_BASE ? [process.env.STOCK_YAHOO_BASE.replace(/\/$/, "")] : ["https://query1.finance.yahoo.com", "https://query2.finance.yahoo.com"];
  for (const host of bases) {
    try {
      const j = await fetchJson<YahooChart>(`${host}${path}`, { provider: "yahoo", ttl: 240_000, retries: 0, timeoutMs: 10_000, headers: UA });
      const k = parseYahoo(j);
      if (!k.length) throw new ProviderError("yahoo", null, j?.chart?.error?.description ?? `no candles for ${symbol}`);
      return tf === "4h" ? resample(k, TF_MS["4h"]) : k;
    } catch (e) { lastErr = e; }
  }
  throw lastErr instanceof Error ? lastErr : new ProviderError("yahoo", null, "request failed");
}

/** Candles for one contract on 1h, 4h or 1d, from Binance first and the real market second. */
export async function stockCandles(inst: Pick<Instrument, "binance" | "yahoo">, tf: StockTf, limit = 300): Promise<StockCandles> {
  const notes: string[] = [];
  try {
    const rows = await binanceJson<unknown[][]>(`/fapi/v1/klines?symbol=${inst.binance}&interval=${tf}&limit=${Math.min(limit, 1500)}`, 60_000);
    const k = parseBinanceKlines(rows);
    if (k.length >= 60) return { candles: k.slice(-limit), source: "binance" };
    notes.push(`Binance returned ${k.length} candles`);
  } catch (e) { notes.push(`Binance: ${(e as Error).message.replace(/^\[[^\]]+\] /, "")}`); }
  if (inst.yahoo) {
    try {
      const k = await yahoo(inst.yahoo, tf);
      return { candles: k.slice(-limit), source: "yahoo", note: `Underlying market (${inst.yahoo}); ${notes.join("; ")}` };
    } catch (e) { notes.push(`Yahoo: ${(e as Error).message.replace(/^\[[^\]]+\] /, "")}`); }
  }
  return { candles: [], source: "none", note: notes.join("; ") };
}

/** For the Status page and the diagnosis: which source answered on the last scan, and how long ago. */
export interface StockHealth { at: number | null; source: string | null; listSource: string | null; ok: number; failed: number; lastError: string | null; binanceBlocked: boolean }
export async function stockHealth(): Promise<StockHealth> {
  const [row, blocked] = await Promise.all([readCache(HEALTH_KEY), binanceBlocked()]);
  const v = row?.value ?? {};
  return { at: row?.at ?? null, source: v.source ?? null, listSource: v.listSource ?? null, ok: Number(v.ok ?? 0), failed: Number(v.failed ?? 0), lastError: v.lastError ?? null, binanceBlocked: blocked };
}
export async function saveStockHealth(v: { source: string; listSource: string; ok: number; failed: number; lastError: string | null }): Promise<void> {
  await writeCache(HEALTH_KEY, v);
}

/** Tests only. */
export function stocksResetMemoryForTests(): void { blockedUntil = 0; blockChecked = 0; listMem = null; }

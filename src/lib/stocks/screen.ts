/* eslint-disable @typescript-eslint/no-explicit-any */
// Stage 57 - the stock, ETF, commodity and currency screener. Same engine and the same strict Confirmed rules as the
// crypto screener (score band, higher timeframe, the engine's own record on the chart, a market gate), plus one rule
// crypto does not need: new calls only while the real market behind the contract is open, and never on a Friday
// afternoon (a weekend gap can jump straight through a stop).
//
// New calls are queued in the same signals ledger as Confirmed Trades (kind "stock"), so they get the same delivery
// log, follow-ups, grading and recap. They only go to members and groups that switched stock calls on.

import type { SupabaseClient } from "@supabase/supabase-js";
import { analyzeTimeframe, type Setup, type TimeframeAnalysis } from "@/lib/ta/analysis";
import { categorize, detailSnapshot, type EngineRecord } from "@/lib/market/categorize";
import { engineRecord } from "@/lib/ta/backtest";
import { holdCheck, SCREEN_CANDLES, type FrozenSetup, type HoldResult } from "@/lib/market/signal-state";
import { sma } from "@/lib/ta/indicators";
import type { Candle } from "@/lib/types";
import { recordFrom, type SignalRecord, type LiveRecord } from "@/lib/signal-record";
import { assetKey, sessionOf, signalId, tabOf, type Instrument, type Session } from "./instruments";
import { stockCandles, stockInstruments, saveStockHealth, type StockCandles, type StockTf } from "./data";

export const STOCK_TFS: StockTf[] = ["1h", "4h", "1d"];
export const STOCK_BATCH = 8;

/** What a stock call carries in signals.payload (read by the sender, the follow-ups and the chart). */
export interface StockSignal {
  market: "stock";
  binance: string; ticker: string; name: string; cls: Instrument["cls"]; venueMarket: Instrument["market"];
  timeframe: string; price: number; setup: Setup; qualifies: string[];
  source: string; session: string;
  /** Crypto was choppy when this call was made: the message says stocks are where the setups are. */
  cryptoChoppy: boolean; cryptoHeadline: string | null;
  /** Stage 59: past win rate (engine backtest on this chart; live calls added at send time). */
  record?: SignalRecord | null; live?: LiveRecord | null;
}

/** The ledger row for a new stock call. One per contract, timeframe, side and levels per hour (a retried scan never repeats it). */
export function stockQueueRow(p: StockSignal, o: { htfAligned: boolean | null; hourBucket: string }): Record<string, unknown> {
  const s = p.setup, sl = s.stopLosses[0].price, tp1 = s.takeProfits[0]?.price ?? null;
  return {
    dedupe_key: `${assetKey(p.binance)}|${p.timeframe}|${s.side}|${s.entry.low}|${s.entry.high}|${sl}|${tp1}|${o.hourBucket}`,
    coingecko_id: signalId(p.binance), asset_key: assetKey(p.binance), symbol: p.ticker, timeframe: p.timeframe, side: s.side, kind: "stock",
    entry_low: s.entry.low, entry_high: s.entry.high, entry_mid: s.entry.mid, sl1: sl, tp1,
    tp2: s.takeProfits[1]?.price ?? null, tp3: s.takeProfits[2]?.price ?? null,
    rr_tp2: s.riskRewardTp2, confidence: s.confidence, price_at_signal: p.price,
    htf_aligned: o.htfAligned, volume_24h: null, market_rank: null, payload: p,
  };
}

/** US market gate (the stock version of the crypto regime gate): no new US longs while the S&P 500 is in a downtrend. */
export interface StockRegime { spy: "up" | "down" | "sideways" | null; note: string | null }
export function spyRegime(daily: Candle[]): StockRegime {
  if (daily.length < 200) return { spy: null, note: null };
  const closes = daily.map((c) => c.close), n = closes.length;
  const s200 = sma(closes, 200)[n - 1], s50 = sma(closes, 50)[n - 1], p = closes[n - 1];
  if (s200 == null || s50 == null) return { spy: null, note: null };
  const spy = p > s200 && s50 > s200 ? "up" : p < s200 && s50 < s200 ? "down" : "sideways";
  return { spy, note: spy === "down" ? "The S&P 500 (SPY) is below its 200-day average with the 50-day under it: US longs fail most often in that tape." : null };
}
export function stockRegimeAllows(r: StockRegime, inst: Pick<Instrument, "market" | "ticker">, side: "LONG" | "SHORT"): { ok: boolean; reason: string | null } {
  if (inst.market !== "us" || r.spy !== "down" || side !== "LONG" || inst.ticker === "SPY") return { ok: true, reason: null };
  return { ok: false, reason: r.note };
}

/** Pure: the decision for one contract and timeframe. Mirrors the crypto screener, plus the market-hours gate. */
export function decideStock(o: {
  a: TimeframeAnalysis; htf: TimeframeAnalysis | null; record: EngineRecord | null; regime: { ok: boolean; reason: string | null };
  candles: Candle[]; tf: string; before: any | null; session: Session; now: number;
}): { category: "confirmed" | "watching" | "none"; reasons: string[]; qualifies: string[]; promote: boolean; ended: HoldResult | null; detail: Record<string, unknown>; frozen: FrozenSetup | null } {
  const { a, before, session } = o;
  const ctx = { htf: o.htf, record: o.record, regime: o.regime };
  const strict = categorize(a, ctx);
  const nowIso = new Date(o.now).toISOString();
  const frozen = before?.category === "confirmed" ? ((before.detail as { setup?: FrozenSetup } | null)?.setup ?? null) : null;
  let hold: HoldResult | null = null;
  if (frozen) hold = holdCheck({ a, candles: o.candles, setup: frozen, since: before.category_since ?? nowIso, tf: o.tf, regimeOk: o.regime.ok, regimeReason: o.regime.reason, now: o.now });
  const held = !!(frozen && hold?.held);
  const ended = frozen && hold && !hold.held ? hold : null;
  // The market-hours gate: a setup that qualifies while the market is shut, or on a Friday afternoon, waits.
  const shut = strict.category === "confirmed" && (!session.open || session.closingSoon);
  const shutWatch = shut ? [{ what: "Qualifies, market is closed", why: session.closingSoon ? `${session.label}, and the weekend close is near: a new trade would sit through a price gap.` : `${session.label}: Binance's contract trades, but the real market behind it does not, so the price can jump at the open.`, needs: "The market opening (or Monday, after a Friday afternoon) with the setup still standing." }] : [];
  const category = held ? "confirmed" : ended && strict.category === "confirmed" ? "watching" : shut ? "watching" : strict.category;
  const reasons = held ? ((before.detail?.qualifies as string[] | undefined) ?? strict.reasons) : ended ? [ended.reason!, ...(strict.category === "confirmed" ? [] : strict.reasons)] : shut ? shutWatch.map((w) => w.what) : strict.reasons;
  const snap = detailSnapshot(a, strict, ctx) as Record<string, unknown>;
  const detail = held
    ? { ...snap, setup: frozen, qualifies: reasons, watch: [], signal: { state: "active", since: before.category_since } }
    : ended
      ? { ...snap, qualifies: [], watch: [{ what: "Was a stock call, signal ended", why: ended.reason, needs: "A fresh confirmation on a later scan." }, ...(strict.category === "confirmed" ? [] : strict.watch)], signal: { state: "ended", end: ended.end, at: nowIso, reason: ended.reason } }
      : shut ? { ...snap, qualifies: [], watch: [...shutWatch, ...strict.watch] }
        : category === "confirmed" ? { ...snap, signal: { state: "active", since: nowIso } } : snap;
  const promote = !held && category === "confirmed" && (before?.category ?? "none") !== "confirmed" && !!a.setup;
  return { category, reasons, qualifies: strict.qualifies, promote, ended, detail, frozen: held ? frozen : null };
}

export interface StockScanReport { batch: string; scanned: string[]; rows: number; promoted: string[]; queued: number; source: Record<string, number>; failed: string[]; listSource: string; cryptoChoppy: boolean; warning?: string }

/**
 * One pass over a batch of contracts (the batch rotates every 5 minutes; all=true scans everything, used by tests).
 * `candles` can be replaced in tests; `cryptoRegime` is the crypto market label (choppy, risk-on, ...).
 */
export async function screenStocks(sb: SupabaseClient, o: { batch?: number | null; all?: boolean; now?: number; cryptoRegime?: { label: string; headline: string } | null; candles?: typeof stockCandles } = {}): Promise<StockScanReport> {
  const now = o.now ?? Date.now();
  const getK = o.candles ?? stockCandles;
  const { list, source: listSource } = await stockInstruments();
  const batches = Math.max(1, Math.ceil(list.length / STOCK_BATCH));
  const batch = o.all ? -1 : o.batch != null ? ((o.batch % batches) + batches) % batches : Math.floor(new Date(now).getUTCMinutes() / 5 + new Date(now).getUTCHours() * 12) % batches;
  const slice = o.all ? list : list.slice(batch * STOCK_BATCH, batch * STOCK_BATCH + STOCK_BATCH);
  const choppy = o.cryptoRegime?.label === "choppy";
  const spyK = await getK({ binance: "SPYUSDT", yahoo: "SPY" }, "1d", 300).catch(() => ({ candles: [] as Candle[], source: "none" as const }));
  const regime = spyRegime(spyK.candles);

  const { data: prevRows, error: prevErr } = await sb.from("stock_metrics").select("asset_key, timeframe, category, category_since, detail, setup_kind").in("asset_key", slice.map((i) => assetKey(i.binance)));
  if (prevErr) throw new Error(`stock_metrics: ${prevErr.message} (run supabase/stage57.sql)`);
  const prev = new Map((prevRows ?? []).map((r: any) => [`${r.asset_key}|${r.timeframe}`, r]));
  const rows: Record<string, unknown>[] = [], queue: Record<string, unknown>[] = [], promoted: string[] = [], failed: string[] = [];
  const srcCount: Record<string, number> = {};
  let lastError: string | null = null;
  const hourBucket = new Date(now).toISOString().slice(0, 13);
  const nowIso = new Date(now).toISOString();

  await Promise.all(slice.map(async (inst) => {
    const ks: StockCandles[] = await Promise.all(STOCK_TFS.map((tf) => getK(inst, tf, SCREEN_CANDLES).catch((e) => ({ candles: [] as Candle[], source: "none" as const, note: (e as Error).message }))));
    const analyses = ks.map((k, i) => (k.candles.length >= 60 ? analyzeTimeframe(STOCK_TFS[i], k.candles) : null));
    if (analyses.every((x) => !x)) { failed.push(inst.ticker); lastError = ks.find((k) => k.note)?.note ?? lastError; return; }
    const session = sessionOf(inst.market, now);
    const daily = ks[2].candles;
    const change24 = daily.length >= 2 ? ((daily[daily.length - 1].close / daily[daily.length - 2].close) - 1) * 100 : null;
    ks.forEach((k, i) => {
      const a = analyses[i];
      if (!a) return;
      srcCount[k.source] = (srcCount[k.source] ?? 0) + 1;
      const tf = STOCK_TFS[i];
      const htf = analyses[i + 1] ?? null;
      const record = a.setup?.kind === "confirmed" && !o.all ? engineRecord(tf, k.candles) : null;
      const reg = a.setup ? stockRegimeAllows(regime, inst, a.setup.side) : { ok: true, reason: null };
      const before = prev.get(`${assetKey(inst.binance)}|${tf}`) ?? null;
      const d = decideStock({ a, htf, record, regime: reg, candles: k.candles, tf, before, session, now });
      const changed = (before?.category ?? "none") !== d.category;
      const htfAligned = a.setup && htf ? !(a.setup.side === "LONG" ? htf.trend.direction === "down" || htf.score <= -15 : htf.trend.direction === "up" || htf.score >= 15) : null;
      if (d.promote && a.setup) {
        const p: StockSignal = { market: "stock", binance: inst.binance, ticker: inst.ticker, name: inst.name, cls: inst.cls, venueMarket: inst.market, timeframe: tf, price: a.price, setup: a.setup, qualifies: d.qualifies, source: k.source, session: session.label, cryptoChoppy: choppy, cryptoHeadline: choppy ? o.cryptoRegime?.headline ?? null : null, record: recordFrom(record, a.setup.side, tf) };
        queue.push(stockQueueRow(p, { htfAligned, hourBucket }));
        promoted.push(`${inst.ticker} ${a.setup.side} ${tf}`);
      }
      const st = d.frozen ?? a.setup;
      rows.push({
        asset_key: assetKey(inst.binance), timeframe: tf, binance_symbol: inst.binance, symbol: inst.ticker, name: inst.name, asset_class: inst.cls, tab: tabOf(inst), market: inst.market,
        source: k.source, session_open: session.open, session_label: session.label,
        price: a.price, change_24h_pct: change24, score: a.score, outlook: a.outlook, rsi: a.momentum.rsi, trend: a.trend.direction,
        category: d.category, category_since: changed ? nowIso : before?.category_since ?? nowIso, watch_reasons: d.reasons, detail: d.detail,
        setup_side: st?.side ?? null, setup_kind: d.frozen ? "confirmed" : a.setup?.kind ?? null, setup_rr: d.frozen ? d.frozen.rr ?? null : a.setup?.riskRewardTp2 ?? null, setup_confidence: st?.confidence ?? null,
        bt_n: record?.n ?? null, bt_winrate: record?.winRate ?? null, updated_at: nowIso,
      });
    });
  }));

  let warning: string | undefined;
  if (queue.length) {
    let { error } = await sb.from("signals").upsert(queue, { onConflict: "dedupe_key", ignoreDuplicates: true });
    if (error) ({ error } = await sb.from("signals").upsert(queue, { onConflict: "dedupe_key", ignoreDuplicates: true }));
    // Not marked as a call on the website when it could not be queued: the next scan finds it again and retries.
    if (error) {
      warning = `stock calls not queued (${error.message}); run supabase/stage57.sql if the message mentions "stock"`;
      const failedKeys = new Set(queue.map((q) => `${q.asset_key}|${q.timeframe}`));
      for (const r of rows) if (failedKeys.has(`${r.asset_key}|${r.timeframe}`)) { r.category = "watching"; r.category_since = (prev.get(`${r.asset_key}|${r.timeframe}`) as any)?.category_since ?? nowIso; }
    }
  }
  if (rows.length) {
    const { error } = await sb.from("stock_metrics").upsert(rows, { onConflict: "asset_key,timeframe" });
    if (error) throw new Error(`stock_metrics: ${error.message}`);
  }
  const mainSource = Object.entries(srcCount).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "none";
  await saveStockHealth({ source: mainSource, listSource, ok: slice.length - failed.length, failed: failed.length, lastError });
  return { batch: o.all ? "all" : `${batch + 1}/${batches}`, scanned: slice.map((i) => i.ticker), rows: rows.length, promoted, queued: warning ? 0 : queue.length, source: srcCount, failed, listSource, cryptoChoppy: choppy, ...(warning ? { warning } : {}) };
}

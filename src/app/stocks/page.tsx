"use client";

import { useEffect, useMemo, useState } from "react";
import { Disclaimer, Empty, OutlookBadge, Section } from "@/components/ui";
import { fmtPct, fmtUsd, pctClass, timeAgo } from "@/lib/format";

interface Lvl { label: string; price: number; rr?: number }
interface Row {
  asset_key: string; timeframe: string; binance_symbol: string; symbol: string; name: string | null; asset_class: "stock" | "etf" | "commodity" | "fx"; tab: "stocks" | "commodities"; market: string;
  source: string | null; session_open: boolean | null; session_label: string | null; price: number; change_24h_pct: number | null; score: number; outlook: string; rsi: number; trend: string;
  category: "confirmed" | "watching" | "none"; category_since: string | null; watch_reasons: string[] | null; setup_side: string | null; setup_kind: string | null; setup_rr: number | null; setup_confidence: number | null; updated_at: string;
  detail: { setup?: { side: string; entry: { low: number; high: number }; takeProfits: Lvl[]; stopLosses: Lvl[]; rr?: number; confidence?: number } | null; qualifies?: string[]; watch?: { what: string; why: string }[] } | null;
}
interface Data { rows: Row[]; tf: string; updatedAt: number | null; note?: string; crypto?: { label: string; headline: string } | null; source?: { source: string | null; list: string | null; at: number | null; binanceBlocked: boolean } | null }

const CLASS: Record<Row["asset_class"], string> = { stock: "Stock", etf: "ETF", commodity: "Commodity", fx: "Currency" };
const TABS = [{ id: "stocks", label: "Stocks & ETFs", tone: "opp-card-green" }, { id: "commodities", label: "Commodities & FX", tone: "opp-card-amber" }] as const;
const VIEWS = [{ id: "calls", label: "Calls" }, { id: "watching", label: "Watching" }, { id: "all", label: "All" }] as const;

export default function StocksPage() {
  const [tf, setTf] = useState("4h");
  const [tab, setTab] = useState<"stocks" | "commodities">("stocks");
  const [view, setView] = useState<"calls" | "watching" | "all">("calls");
  const [got, setGot] = useState<Data | null>(null);
  const [q, setQ] = useState("");
  useEffect(() => {
    let live = true;
    fetch(`/api/stocks?tf=${tf}`).then((r) => r.json()).then((x: Data) => { if (live) setGot({ ...x, tf }); }).catch(() => { if (live) setGot({ rows: [], tf, updatedAt: null, note: "Could not load the stock data." }); });
    return () => { live = false; };
  }, [tf]);
  // While another timeframe loads, show the skeleton rather than the old timeframe's cards.
  const d = got && got.tf === tf ? got : null;

  const counts = useMemo(() => {
    const c = { stocks: 0, commodities: 0 };
    for (const r of d?.rows ?? []) if (r.category === "confirmed") c[r.tab]++;
    return c;
  }, [d]);
  const rows = useMemo(() => {
    const order = { confirmed: 0, watching: 1, none: 2 } as const;
    return (d?.rows ?? [])
      .filter((r) => r.tab === tab)
      .filter((r) => (view === "calls" ? r.category === "confirmed" : view === "watching" ? r.category === "watching" : true))
      .filter((r) => !q || `${r.symbol} ${r.name ?? ""} ${r.binance_symbol}`.toLowerCase().includes(q.toLowerCase()))
      .sort((a, b) => order[a.category] - order[b.category] || Math.abs(b.score) - Math.abs(a.score));
  }, [d, tab, view, q]);
  const choppy = d?.crypto?.label === "choppy";

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">Stocks &amp; commodities</h1>
        <p className="text-sm text-fg-2">Calls on the stocks, ETFs, commodities and currencies that Binance lists as futures (Binance Futures, TradFi tab). Same engine and the same strict rules as Confirmed Trades, and new calls only while the real market is open.</p>
      </div>

      {choppy ? (
        <div className="card border-l-4 p-4" style={{ borderLeftColor: "var(--mint)" }}>
          <div className="text-sm font-semibold" style={{ color: "var(--mint)" }}>🌊 Crypto is choppy right now: stocks are where the setups are</div>
          <p className="mt-1 text-xs text-fg-2">{d?.crypto?.headline} Breakouts fail more often in a range, so this is a good time to look here instead.</p>
        </div>
      ) : d?.crypto ? <p className="text-xs text-fg-3">Crypto market right now: {d.crypto.headline}</p> : null}

      <div className="flex flex-wrap items-center gap-2">
        <div className="opp-tabs" role="tablist">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} className={`opp-tab ${t.tone} ${tab === t.id ? "opp-tab-active" : ""}`} onClick={() => setTab(t.id)}>
              <span className="opp-dot" /><span>{t.label}</span><span className="opp-count">{counts[t.id]} calls</span>
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {["1h", "4h", "1d"].map((t) => <button key={t} className="btn-ghost text-xs" data-active={tf === t} onClick={() => setTf(t)}>{t}</button>)}
        <span className="mx-1 h-4 w-px bg-[var(--border)]" />
        {VIEWS.map((v) => <button key={v.id} className="btn-ghost text-xs" data-active={view === v.id} onClick={() => setView(v.id)}>{v.label}</button>)}
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search TSLA, gold..." className="!py-1 ml-auto w-full text-sm sm:w-48" aria-label="Search" />
      </div>

      {!d ? <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-40 rounded-xl" />)}</div>
        : d.note ? <Empty>{d.note}</Empty>
        : !rows.length ? <Empty>{view === "calls" ? `No ${tab === "stocks" ? "stock" : "commodity"} calls on ${tf} right now. The screener checks every contract about every 30 minutes; calls only start while the market is open. See Watching for what is close.` : "Nothing here yet. The first scan fills this in within about 30 minutes of the update."}</Empty>
        : <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{rows.map((r) => <StockCard key={r.asset_key} r={r} />)}</div>}

      <Section title="Get stock calls in Telegram">
        <p className="text-sm text-fg-2">Stock calls are off by default. In the bot, open <b>Alerts &amp; list</b> and tap <b>📈 Stock calls</b> (or send /stocks), then <b>Turn on</b>. In a group, anyone can turn them on for the group the same way. Follow-ups (entry zone, TP1 to TP3, stop, cancelled) come for every call you receive.</p>
      </Section>

      <p className="text-[11px] leading-relaxed text-fg-3">
        Chart data: {d?.source?.source === "binance" ? "Binance futures (the exact contract)." : "the real market behind each contract (Yahoo Finance), because Binance blocks requests from the US servers this app runs on. The contract follows that price while the market is open."}
        {d?.source?.list === "binance" ? " Contract list: live from Binance." : " Contract list: the contracts named in Binance's listing announcements."}
        {d?.updatedAt ? ` Last scan ${timeAgo(d.updatedAt)}.` : ""} Binance stock futures may not be available in your country; check before you trade.
      </p>
      <Disclaimer />
    </div>
  );
}

function StockCard({ r }: { r: Row }) {
  const s = r.category === "confirmed" ? r.detail?.setup ?? null : null;
  const tone = r.category === "confirmed" ? (r.setup_side === "SHORT" ? "opp-card-red" : "opp-card-green") : r.category === "watching" ? "opp-card-amber" : "";
  const chart = `/api/chart?${new URLSearchParams({ market: "stock", contract: r.binance_symbol, symbol: r.symbol, tf: r.timeframe, ...(s ? { side: s.side, entryLow: String(s.entry.low), entryHigh: String(s.entry.high), tp1: String(s.takeProfits[0]?.price ?? ""), tp2: String(s.takeProfits[1]?.price ?? ""), tp3: String(s.takeProfits[2]?.price ?? ""), sl1: String(s.stopLosses[0]?.price ?? "") } : {}) })}`;
  const why = r.category === "confirmed" ? r.detail?.qualifies?.[0] : r.detail?.watch?.[0] ? `${r.detail.watch[0].what}: ${r.detail.watch[0].why}` : r.watch_reasons?.[0];
  return (
    <div className={`card opp-card ${tone}`}>
      <div className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <a href={`/stocks/${r.binance_symbol}?tf=${r.timeframe}`} className="text-base font-semibold hover:text-mint">{r.symbol}</a>
              <span className="pill pill-gray">{CLASS[r.asset_class]}</span>
              {r.category === "confirmed" ? <span className={`pill ${r.setup_side === "SHORT" ? "pill-red" : "pill-mint"}`}>{r.setup_side} call</span> : r.category === "watching" ? <span className="pill pill-amber">watching</span> : null}
            </div>
            <div className="truncate text-xs text-fg-3">{r.name} · <span className="num">{r.binance_symbol}</span></div>
          </div>
          <div className="text-right">
            <div className="num font-semibold">{fmtUsd(r.price)}</div>
            {r.change_24h_pct != null ? <div className={`num text-xs ${pctClass(r.change_24h_pct)}`}>{fmtPct(r.change_24h_pct)}</div> : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <OutlookBadge outlook={r.outlook} />
          <span className={`pill ${r.session_open ? "pill-mint" : "pill-gray"}`}>{r.session_label ?? (r.session_open ? "market open" : "market closed")}</span>
          <span className="text-fg-3">score {r.score > 0 ? "+" : ""}{Math.round(r.score)} · RSI {Math.round(r.rsi)}</span>
        </div>
        {s ? (
          <div className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-lg bg-[var(--bg-2)] p-3 text-xs">
            <span className="text-fg-3">Entry</span><span className="num text-right">{fmtUsd(s.entry.low)} - {fmtUsd(s.entry.high)}</span>
            {s.takeProfits.slice(0, 3).map((t) => <FragmentRow key={t.label} k={t.label} v={`${fmtUsd(t.price)}${t.rr ? ` (${t.rr}R)` : ""}`} up />)}
            {s.stopLosses.slice(0, 1).map((t) => <FragmentRow key={t.label} k={t.label} v={fmtUsd(t.price)} />)}
            <span className="text-fg-3">Score</span><span className="num text-right">{r.setup_confidence ?? s.confidence}/100 · {r.setup_rr ?? s.rr}R</span>
          </div>
        ) : null}
        {why ? <p className="line-clamp-3 text-xs text-fg-2">{why}</p> : null}
        <div className="flex flex-wrap gap-2">
          <a className="btn-ghost text-xs" href={`/stocks/${r.binance_symbol}?tf=${r.timeframe}`}>📈 Live chart</a>
          <a className="btn-ghost text-xs" href={chart} target="_blank" rel="noreferrer">Chart image</a>
          <a className="btn-ghost text-xs" href={`https://www.binance.com/en/futures/${r.binance_symbol}`} target="_blank" rel="noreferrer">Binance ↗</a>
          {s ? <a className="btn-ghost text-xs" href={`/guide?${new URLSearchParams({ venue: "binance", market: "perp", side: s.side, entry: String((s.entry.low + s.entry.high) / 2), entryLow: String(s.entry.low), entryHigh: String(s.entry.high), stop: String(s.stopLosses[0]?.price ?? ""), tp1: String(s.takeProfits[0]?.price ?? ""), tp2: String(s.takeProfits[1]?.price ?? ""), tp3: String(s.takeProfits[2]?.price ?? ""), symbol: r.binance_symbol.replace(/USDT$/, ""), leverage: "2" })}`}>How to place it</a> : null}
        </div>
        <div className="text-[11px] text-fg-3">{r.category === "confirmed" && r.category_since ? `Call since ${timeAgo(Date.parse(r.category_since))} · ` : ""}updated {timeAgo(Date.parse(r.updated_at))}</div>
      </div>
    </div>
  );
}

function FragmentRow({ k, v, up }: { k: string; v: string; up?: boolean }) {
  return <><span className="text-fg-3">{k}</span><span className={`num text-right ${up ? "up" : "down"}`}>{v}</span></>;
}

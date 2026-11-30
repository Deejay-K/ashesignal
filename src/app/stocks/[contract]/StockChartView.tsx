"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import PriceChart from "@/components/PriceChart";
import { Disclaimer, Empty, OutlookBadge, Section } from "@/components/ui";
import { fmtPct, fmtUsd, pctClass, timeAgo } from "@/lib/format";
import type { Candle } from "@/lib/types";
import type { TimeframeAnalysis, Setup } from "@/lib/ta/analysis";

interface Data {
  error?: string;
  inst: { binance: string; ticker: string; name: string; classLabel: string; market: string; yahoo: string | null };
  tf: string; candles: Candle[]; source: string; note: string | null; analysis: TimeframeAnalysis | null;
  call: { since: string | null; setup: Setup; qualifies: string[] } | null;
  category: string; watch: { what: string; why: string; needs: string }[]; change24h: number | null;
  record: { n: number; winRate: number | null } | null;
  session: { open: boolean; label: string; closingSoon: boolean }; updatedAt: string | null;
}

export default function StockChartView({ contract, initialTf }: { contract: string; initialTf: string }) {
  const [tf, setTf] = useState(initialTf);
  const [got, setGot] = useState<(Data & { key: string }) | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let live = true;
    const key = `${contract}|${tf}`;
    fetch(`/api/stocks/chart?contract=${contract}&tf=${tf}`).then((r) => r.json()).then((x: Data) => { if (live) setGot({ ...x, key }); }).catch(() => { if (live) setGot({ error: "Could not load the chart.", key } as Data & { key: string }); });
    return () => { live = false; };
  }, [contract, tf]);
  const d = got && got.key === `${contract}|${tf}` ? got : null;
  const s = d?.call?.setup ?? null;
  const a = d?.analysis ?? null;
  const price = a?.price ?? d?.candles?.[d.candles.length - 1]?.close ?? null;

  const block = s && d ? [
    `${d.inst.ticker} ${s.side} ${tf} - STOCK CALL - AsheSignal`,
    `Binance Futures (TradFi): ${d.inst.binance}`,
    `Entry: ${fmtUsd(s.entry.low)} - ${fmtUsd(s.entry.high)}`,
    ...s.takeProfits.slice(0, 3).map((t) => `${t.label}: ${fmtUsd(t.price)} (${t.rr}R)`),
    ...s.stopLosses.map((t) => `${t.label}: ${fmtUsd(t.price)}`),
    `Leverage: ${Math.max(1, Math.min(5, Number(s.leverage?.recommended ?? 1)))}x at most`,
    `Size: risk 1% of account between entry and SL1`,
  ].join("\n") : "";
  const guide = s && d ? `/guide?${new URLSearchParams({ venue: "binance", market: "perp", side: s.side, entry: String(s.entry.mid), entryLow: String(s.entry.low), entryHigh: String(s.entry.high), stop: String(s.stopLosses[0].price), tp1: String(s.takeProfits[0]?.price ?? ""), tp2: String(s.takeProfits[1]?.price ?? ""), tp3: String(s.takeProfits[2]?.price ?? ""), symbol: d.inst.binance.replace(/USDT$/, ""), leverage: String(Math.max(1, Math.min(5, Number(s.leverage?.recommended ?? 1)))) })}` : null;

  return (
    <div className="space-y-4">
      <Link href="/stocks" className="text-xs text-fg-3 hover:text-mint">← All stock calls</Link>
      {d?.error ? <Empty>{d.error}</Empty> : (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-bold">{d?.inst.ticker ?? contract.replace(/USDT$/, "")}</h1>
                {d ? <span className="pill pill-gray">{d.inst.classLabel}</span> : null}
                {s ? <span className={`pill ${s.side === "SHORT" ? "pill-red" : "pill-mint"}`}>{s.side} call</span> : d?.category === "watching" ? <span className="pill pill-amber">watching</span> : null}
                {d ? <span className={`pill ${d.session.open ? "pill-mint" : "pill-gray"}`}>{d.session.label}</span> : null}
              </div>
              <div className="text-xs text-fg-3">{d?.inst.name} · <span className="num">{contract}</span> on Binance Futures (TradFi tab)</div>
            </div>
            <div className="text-right">
              <div className="num text-lg font-semibold">{price != null ? fmtUsd(price) : "-"}</div>
              {d?.change24h != null ? <div className={`num text-xs ${pctClass(d.change24h)}`}>{fmtPct(d.change24h)} today</div> : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {["1h", "4h", "1d"].map((t) => <button key={t} className="btn-ghost text-xs" data-active={tf === t} onClick={() => setTf(t)}>{t}</button>)}
            {a ? <OutlookBadge outlook={a.outlook} /> : null}
            {a ? <span className="text-xs text-fg-3">score {a.score > 0 ? "+" : ""}{a.score} · RSI {a.momentum.rsi.toFixed(0)} · trend {a.trend.direction}</span> : null}
          </div>

          <section className="card p-2 sm:p-3">
            {!d ? <div className="h-[300px] animate-pulse rounded-lg bg-bg-3 sm:h-[420px]" /> : d.candles.length ? <PriceChart candles={d.candles} analysis={a} /> : <Empty>No chart data for this timeframe right now{d.note ? ` (${d.note})` : ""}.</Empty>}
            {d ? <p className="px-1 pt-2 text-[11px] text-fg-3">{d.source === "binance" ? "Candles: Binance futures, the exact contract." : `Candles: the real market behind the contract${d.inst.yahoo ? ` (${d.inst.yahoo})` : ""}. They exist only while that market is open; Binance's contract follows this price then.`} {s ? "The levels drawn are the call members received." : "Levels drawn are the engine's current read, not a call."}</p> : null}
          </section>

          {s ? (
            <Section title={`Stock call: ${s.side} ${tf}`} right={d?.call?.since ? <span className="text-xs text-fg-3">since {timeAgo(Date.parse(d.call.since))}</span> : null}>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
                  <span className="text-fg-3">Entry</span><span className="num text-right">{fmtUsd(s.entry.low)} - {fmtUsd(s.entry.high)}</span>
                  {s.takeProfits.slice(0, 3).map((t) => <Row key={t.label} k={t.label} v={`${fmtUsd(t.price)} (${t.rr}R)`} cls="up" />)}
                  {s.stopLosses.map((t) => <Row key={t.label} k={t.label} v={fmtUsd(t.price)} cls="down" />)}
                  <span className="text-fg-3">Score</span><span className="num text-right">{s.confidence}/100 · {s.riskRewardTp2}R</span>
                </div>
                <div className="space-y-2 text-xs text-fg-2">
                  {(d?.call?.qualifies ?? []).slice(0, 4).map((q) => <p key={q}>✓ {q}</p>)}
                  {d?.record ? <p className="text-fg-3">Engine record on this chart: {d.record.winRate ?? "?"}% winners over {d.record.n} past signals.</p> : null}
                </div>
              </div>
              <pre className="mt-3 overflow-x-auto rounded-lg bg-[var(--bg-2)] p-3 text-xs">{block}</pre>
              <div className="mt-3 flex flex-wrap gap-2">
                <button className="btn-ghost text-xs" onClick={() => { navigator.clipboard?.writeText(block).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => {}); }}>{copied ? "Copied" : "Copy the setup"}</button>
                {guide ? <a className="btn-ghost text-xs" href={guide}>How to place it</a> : null}
                <a className="btn-ghost text-xs" href={`https://www.binance.com/en/futures/${contract}`} target="_blank" rel="noreferrer">Open on Binance ↗</a>
              </div>
            </Section>
          ) : d ? (
            <Section title={d.category === "watching" ? "Watching, not a call" : "No call right now"}>
              {d.watch.length ? <ul className="space-y-2 text-sm">{d.watch.slice(0, 4).map((w) => <li key={w.what}><b>{w.what}</b><div className="text-xs text-fg-2">{w.why}</div><div className="text-xs text-fg-3">Needs: {w.needs}</div></li>)}</ul> : <p className="text-sm text-fg-2">This contract is not a stock call right now; the levels on the chart are the engine's current read, not a trade. Calls only go out while the real market is open, with the same strict rules as Confirmed Trades.</p>}
              <a className="btn-ghost mt-3 inline-block text-xs" href={`https://www.binance.com/en/futures/${contract}`} target="_blank" rel="noreferrer">Open on Binance ↗</a>
            </Section>
          ) : null}
          {d?.updatedAt ? <p className="text-[11px] text-fg-3">Screener last checked this {timeAgo(Date.parse(d.updatedAt))}. Binance stock futures may not be available in your country; check before you trade.</p> : null}
        </>
      )}
      <Disclaimer />
    </div>
  );
}

function Row({ k, v, cls }: { k: string; v: string; cls: string }) {
  return <><span className="text-fg-3">{k}</span><span className={`num text-right ${cls}`}>{v}</span></>;
}

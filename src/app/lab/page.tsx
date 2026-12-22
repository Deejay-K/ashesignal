"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Disclaimer, Empty, Section } from "@/components/ui";
import { timeAgo } from "@/lib/format";
import type { VariantAgg } from "@/app/api/lab/route";
import LiveRules from "@/components/LiveRules";

interface ChartRec { assetKey: string; symbol: string; timeframe: string; filled: number; winRate: number | null; expectancyR: number | null; updatedAt: string }
interface Res {
  variants: VariantAgg[]; best: ChartRec[]; worst: ChartRec[]; coverage: number; updatedAt: number | null; note?: string;
  live?: { lean: boolean; withTrend: boolean; deviation: boolean; retest: boolean; rangeMode: boolean; btcMode: string; tp2Min: number; plan?: "trend" | "classic"; trendStretch?: number; band?: number };
  newest?: { id: string; filled: number; winRate: number | null; expectancyR: number | null }[];
  rulesChangedAt?: number | null; retestedSinceChange?: number; mixed?: boolean;
  adopt?: { auto: boolean; minCharts: number; minProdTrades: number; minVariantTrades: number; minShareOfProd: number; minGainR: number; minGainNewR: number; maxWinRateDrop: number; minHoursBetween: number };
  history?: { at: string; by: string | null; note: string | null }[];
}

const GROUPS: Record<string, string> = { baseline: "Baseline", rules: "Price-action rules (tested one change at a time)", btc: "Bitcoin's role", band: "Score band", targets: "Target minimums", volume: "Volume gate", filters: "Extra filters" };
const RULE_NAMES: [keyof NonNullable<Res["live"]>, string][] = [["lean", "Fewer inputs (50 EMA trend)"], ["withTrend", "No conflicting votes"], ["deviation", "Failed breakouts and sweeps"], ["retest", "Breakout and retest"], ["rangeMode", "Range mode"]];

export default function LabPage() {
  const [d, setD] = useState<Res | null>(null);
  useEffect(() => { fetch("/api/lab").then((r) => r.json()).then(setD).catch(() => setD({ variants: [], best: [], worst: [], coverage: 0, updatedAt: null, note: "Could not load." })); }, []);
  const prod = d?.variants.find((v) => v.id === "production");
  const verdicts = useMemo(() => {
    if (!d || !prod || prod.filled < 30) return [];
    const out: string[] = [];
    for (const v of d.variants) {
      if (v.id === "production" || v.filled < 30 || v.expectancyR == null || prod.expectancyR == null) continue;
      const dE = v.expectancyR - prod.expectancyR;
      const dW = (v.winRate ?? 0) - (prod.winRate ?? 0);
      if (dE >= 0.08 && v.filled >= prod.filled * 0.4) out.push(`"${v.label}" would add about ${dE.toFixed(2)}R per trade (${dW >= 0 ? "+" : ""}${dW} points of win rate) with ${Math.round((100 * v.filled) / prod.filled)}% of the trade count.`);
      if (dE <= -0.08) out.push(`"${v.label}" is worse: ${dE.toFixed(2)}R per trade versus production.`);
    }
    if (!out.length) out.push("No variant beats production by a meaningful margin yet; the current rules hold up across the tested charts.");
    return out;
  }, [d, prod]);

  const betterIds = useMemo(() => (d && prod && prod.filled >= 30 ? d.variants.filter((v) => v.id !== "production" && v.filled >= 30 && v.expectancyR != null && prod.expectancyR != null && v.expectancyR - prod.expectancyR >= 0.08 && v.filled >= prod.filled * 0.4).map((v) => v.id) : []), [d, prod]);
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">Engine Lab</h1>
        <p className="text-sm text-fg-2">The worker backtests the engine&apos;s own rules in several variants across the top 40 coins on 1h, 4h and 1d (walk-forward on closed candles, 30/30/40 partial exits, break-even after TP1, real fills and fees). This is how a rule change earns its place: it has to beat production here first.{d?.updatedAt ? ` Updated ${timeAgo(d.updatedAt)}; ${d.coverage} chart${d.coverage === 1 ? "" : "s"} covered.` : ""}</p>
      </div>
      {!d ? <div className="card h-40 animate-pulse" /> : d.note ? <Empty>{d.note}</Empty> : !d.variants.some((v) => v.filled) ? (
        <Empty>No lab results yet. The worker runs the lab every 5 minutes, a few charts per run; the table fills over the first few hours. You can also open <code>/api/cron/lab?secret=…</code> a few times to speed it up.</Empty>
      ) : (
        <>
          <Section title="What the data says">
            <ul className="list-disc space-y-1 pl-5 text-sm text-fg-2">{verdicts.length ? verdicts.map((v, i) => <li key={i}>{v}</li>) : <li>Fewer than 30 filled trades for production so far; verdicts appear once there is enough data to mean something.</li>}</ul>
            <p className="mt-2 text-xs text-fg-3">Read these as evidence, not proof: past candles, no slippage, one position at a time per chart. A variant needs a clear edge in expectancy with a decent trade count before it is worth shipping.</p>
          </Section>
          {d.live ? (
            <Section title="Rules live right now">
              {d.live.plan === "trend" ? (
                <div className="space-y-2 text-sm text-fg-2">
                  <p><b className="text-fg">Trend plan.</b> A Confirmed Trade needs all of this on a closed 4h or 1d candle:</p>
                  <ul className="list-disc space-y-1 pl-5">
                    <li>price on the right side of the 200 average (above for a long, below for a short)</li>
                    <li>a strong move: at least {d.live.trendStretch} average candles (ATR) away from the 20 average</li>
                    <li>score beyond ±{d.live.band}, and the higher timeframe not against it</li>
                  </ul>
                  <p>Stop 2.5 ATR away, targets at 2, 3.5 and 6 ATR (30% / 30% / 40%), stop to entry after TP1.</p>
                  <p className="text-xs text-fg-3">Tested on 10 major coins from March 2022 to December 2026 (2,600+ trades): about 57% winners and a small gain per trade at 0.2% fees, roughly zero at 0.6% fees. The gain is within the margin of error, so treat it as a plan with a decent hit rate, not a money machine.</p>
                </div>
              ) : (
              <div className="flex flex-wrap gap-2 text-xs">
                {RULE_NAMES.map(([k, label]) => <span key={k} className={`pill ${d.live![k] ? "pill-mint" : "pill-gray"}`}>{d.live![k] ? "✓" : "✗"} {label}</span>)}
                <span className={`pill ${d.live.btcMode === "dial" ? "pill-mint" : "pill-gray"}`}>BTC: {d.live.btcMode === "dial" ? "risk dial" : d.live.btcMode === "off" ? "ignored" : "switch (old rule)"}</span>
                <span className={`pill ${d.live.tp2Min >= 2 ? "pill-mint" : "pill-gray"}`}>R:R to TP2: {d.live.tp2Min}+</span>
              </div>
              )}
              <p className="mt-2 text-xs text-fg-2">
                {d.adopt?.auto ? `The Lab switches a rule on (or off) by itself only when, over at least ${d.adopt.minCharts} charts re-tested under the current rules, that one change adds at least ${d.adopt.minGainR}R per trade, keeps at least ${Math.round(d.adopt.minShareOfProd * 100)}% of the trades (${d.adopt.minVariantTrades}+), costs no more than ${d.adopt.maxWinRateDrop} points of win rate, and also wins on the newest 40% of candles alone. One change at a time, at most every ${Math.round(d.adopt.minHoursBetween / 24)} days, so each change can be judged on its own.` : "Automatic adoption is off (ENGINE_AUTO_ADOPT=off): the results below are for information only."}
                {d.rulesChangedAt ? ` Rules last changed ${timeAgo(d.rulesChangedAt)}; ${d.retestedSinceChange ?? 0} of 120 charts re-tested since.` : ""}
                {d.mixed ? " Until 20 charts are re-tested, the table mixes results from before the last change." : ""}
              </p>
              {d.history?.length ? <ul className="mt-2 space-y-1 text-xs text-fg-3">{d.history.slice(0, 5).map((h, i) => <li key={i}>{new Date(h.at).toISOString().slice(0, 16).replace("T", " ")} UTC · {h.by === "engine-lab" ? "Lab" : h.by ?? "owner"}: {h.note}</li>)}</ul> : null}
            </Section>
          ) : null}
          <LiveRules betterVariantIds={betterIds} />
          <Section title="Rule variants (pooled across all charts)">
            <div className="space-y-3">
              {Object.keys(GROUPS).map((g) => {
                const rows = d.variants.filter((v) => v.group === g);
                return rows.length ? (
                  <div key={g}>
                    <div className="mb-1 text-[10px] uppercase tracking-wider text-fg-3">{GROUPS[g]}</div>
                    <div className="space-y-2">{rows.map((v) => <VariantCard key={v.id} v={v} prod={prod} newest={d.newest?.find((n) => n.id === v.id)} />)}</div>
                  </div>
                ) : null;
              })}
            </div>
            <p className="mt-3 text-[11px] text-fg-3">Win rate counts a trade as won when it made money after fees. Per trade is the average result in R (1R = the money at risk to the stop), after 0.2% round-trip fees and with fills at the first price in the entry zone. Newest is the most recent 40% of each chart alone: a rule has to win there too.</p>
          </Section>
          <div className="grid gap-4 lg:grid-cols-2">
            <Section title="Where the engine works best (production rules)">
              <RecTable rows={d.best} />
            </Section>
            <Section title="Where it does not">
              <RecTable rows={d.worst} />
              <p className="mt-2 text-xs text-fg-3">A handful of trades per chart is mostly luck, good or bad: judge the rules by the pooled numbers above.</p>
            </Section>
          </div>
        </>
      )}
      <Disclaimer />
    </div>
  );
}

const signed = (x: number | null | undefined) => (x == null ? "-" : `${x > 0 ? "+" : ""}${x}R`);
const tone = (x: number | null | undefined) => (x == null ? "" : x > 0 ? "up" : x < 0 ? "down" : "");

/** One variant as a card: every number stays visible on a phone (the old table hid them past the right edge). */
function VariantCard({ v, prod, newest }: { v: VariantAgg; prod?: VariantAgg; newest?: { winRate: number | null; expectancyR: number | null } }) {
  const live = v.id === "production";
  const diff = prod && !live && v.expectancyR != null && prod.expectancyR != null && v.filled >= 30 ? v.expectancyR - prod.expectancyR : null;
  const cells: [string, string, string][] = [
    ["Trades", String(v.filled), ""],
    ["Win rate", v.winRate != null ? `${v.winRate}%` : "-", ""],
    ["Per trade", signed(v.expectancyR), tone(v.expectancyR)],
    ["Newest", signed(newest?.expectancyR), tone(newest?.expectancyR)],
  ];
  return (
    <div className={`card-3 p-3 ${live ? "border-mint" : ""}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <span className="text-sm">{v.label}</span>
        {live ? <span className="pill pill-mint">live</span> : diff == null ? null : diff >= 0.08 ? <span className="pill pill-mint">better</span> : diff <= -0.08 ? <span className="pill pill-red">worse</span> : <span className="pill pill-gray">about the same</span>}
      </div>
      <div className="mt-2 grid grid-cols-4 gap-2">
        {cells.map(([k, x, t]) => <div key={k}><div className="text-[10px] uppercase tracking-wider text-fg-3">{k}</div><div className={`num text-sm ${t}`}>{x}</div></div>)}
      </div>
      <div className="mt-1 text-[11px] text-fg-3">{["1h", "4h", "1d"].filter((tf) => v.byTf[tf]?.filled).map((tf) => `${tf}: ${v.byTf[tf].winRate}% / ${signed(v.byTf[tf].expectancyR)}`).join(" · ")}</div>
    </div>
  );
}

function RecTable({ rows }: { rows: ChartRec[] }) {
  if (!rows.length) return <p className="text-sm text-fg-3">Not enough trades per chart yet.</p>;
  return (
    <div className="table-scroll">
      <table>
        <thead><tr><th>Chart</th><th className="text-right">Trades</th><th className="text-right">Win rate</th><th className="text-right">Expectancy</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.assetKey}|${r.timeframe}`}>
              <td><Link className="link" href={`/token/${r.assetKey.replace(/^cg:/, "")}?tf=${r.timeframe}`}>{r.symbol}</Link> <span className="text-fg-3">{r.timeframe}</span></td>
              <td className="num text-right">{r.filled}</td>
              <td className="num text-right">{r.winRate != null ? `${r.winRate}%` : "-"}</td>
              <td className={`num text-right ${(r.expectancyR ?? 0) > 0 ? "up" : "down"}`}>{r.expectancyR != null ? `${r.expectancyR > 0 ? "+" : ""}${r.expectancyR}R` : "-"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

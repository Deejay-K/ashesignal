// Engine Lab: the rule variants the worker backtests side by side. "production" is what the app ships (the live rules,
// including any rule the Lab adopted before).
//
// Stage 60: each new rule (lean inputs, no conflicting votes, failed breakouts and sweeps, breakout and retest, range
// mode, BTC as a risk dial, R:R 2:1) is tested as a one-change variant of the LIVE rules: "With X" while X is off,
// "Without X" once it is on. The worker adopts a winner automatically, one rule at a time, only after every chart was
// re-tested under the current rules (see decideAdoption). So the data decides, and every change can be traced.
import type { BacktestOpts } from "./backtest";
import type { GateOptions } from "./analysis";

export type LabGroup = "baseline" | "band" | "targets" | "volume" | "filters" | "rules" | "btc";
export interface LabVariant { id: string; label: string; opts: BacktestOpts; group: LabGroup; /** The change to the live rules this variant tests (adoptable variants only). */ patch?: Partial<GateOptions> }

export const LAB_VARIANTS: LabVariant[] = [
  { id: "production", label: "Production rules (confirmed only)", group: "baseline", opts: { onlyConfirmed: true } },
  { id: "all_tradeable", label: "Confirmed + speculative (old behaviour)", group: "baseline", opts: { onlyConfirmed: false } },
  { id: "band30", label: "Score band ±30", group: "band", opts: { onlyConfirmed: true, gates: { band: 30 } } },
  { id: "band45", label: "Score band ±45", group: "band", opts: { onlyConfirmed: true, gates: { band: 45 } } },
  { id: "tp1_15", label: "TP1 at least 1.5R", group: "targets", opts: { onlyConfirmed: true, gates: { tp1Min: 1.5 } } },
  { id: "tp1_08", label: "TP1 at least 0.8R (looser)", group: "targets", opts: { onlyConfirmed: true, gates: { tp1Min: 0.8, tp2Min: 1.2 } } },
  { id: "vol12", label: "Volume at least 1.2x", group: "volume", opts: { onlyConfirmed: true, gates: { volMin: 1.2 } } },
  { id: "stretch15", label: "Max 1.5 ATR from 20 EMA", group: "filters", opts: { onlyConfirmed: true, gates: { stretchMax: 1.5 } } },
  // Stage 49: wider stops, with the reward gates scaled down by the same factor so the same price targets qualify.
  // Compare win rate AND expectancy with production: a wider stop wins more often but each win is fewer R.
  { id: "stops12", label: "Wider stops: 1.2 ATR past the zone", group: "filters", opts: { onlyConfirmed: true, gates: { slMinAtr: 1.2, slBufAtr: 0.4, tp1Min: 0.8, tp2Min: 1.2 } } },
  { id: "stops15", label: "Wider stops: 1.5 ATR past the zone", group: "filters", opts: { onlyConfirmed: true, gates: { slMinAtr: 1.5, slBufAtr: 0.5, tp1Min: 0.6, tp2Min: 0.9 } } },
  { id: "stops20", label: "Wider stops: 2.0 ATR past the zone", group: "filters", opts: { onlyConfirmed: true, gates: { slMinAtr: 2.0, slBufAtr: 0.6, tp1Min: 0.5, tp2Min: 0.75 } } },
  { id: "htf", label: "Plus higher-timeframe agreement", group: "filters", opts: { onlyConfirmed: true, htfFilter: true } },
  { id: "strict", label: "Strict: band 45 + vol 1.2 + HTF", group: "filters", opts: { onlyConfirmed: true, htfFilter: true, gates: { band: 45, volMin: 1.2 } } },
];

/** Stage 60: the switchable rules, in plain words. */
export const RULE_LABEL: Record<"lean" | "withTrend" | "deviation" | "retest" | "rangeMode", string> = {
  lean: "fewer inputs (50 EMA trend only; no 20 EMA, VWAP or 200 SMA vote; single candles only at key levels)",
  withTrend: "no conflicting votes (counter-trend only as a labeled reversal: close past the last swing, score 10 beyond the band)",
  deviation: "failed breakouts and liquidity sweeps as triggers (stop beyond the wick)",
  retest: "breakout and retest (a fresh break alone no longer triggers)",
  rangeMode: "range mode (fade the edges of a trendless chart, skip the middle)",
};
export const BTC_LABEL: Record<"block" | "dial" | "off", string> = {
  block: "BTC as a switch (old rule: BTC downtrend blocks alt longs)",
  dial: "BTC as a risk dial (against BTC: score 10 beyond the band and half size; decoupled coins exempt; 7% BTC crash pauses longs)",
  off: "BTC ignored entirely",
};

/** Every variant for the current live rules: the fixed ones plus one "flip" per rule, the other BTC modes and R:R 2:1. */
export function labVariants(live: Required<GateOptions>): LabVariant[] {
  const out = [...LAB_VARIANTS];
  for (const k of Object.keys(RULE_LABEL) as (keyof typeof RULE_LABEL)[]) {
    const patch = { [k]: !live[k] } as Partial<GateOptions>;
    out.push({ id: `rule_${k}`, label: `${live[k] ? "Without" : "With"}: ${RULE_LABEL[k]}`, group: "rules", opts: { onlyConfirmed: true, gates: patch }, patch });
  }
  for (const m of ["block", "dial", "off"] as const) {
    if (m === live.btcMode) continue;
    out.push({ id: `btc_${m}`, label: BTC_LABEL[m], group: "btc", opts: { onlyConfirmed: true, gates: { btcMode: m } }, patch: { btcMode: m } });
  }
  if (live.tp2Min < 2) out.push({ id: "rr2", label: "R:R at least 2:1 to TP2", group: "targets", opts: { onlyConfirmed: true, gates: { tp2Min: 2 } }, patch: { tp2Min: 2 } });
  return out;
}

export interface VariantAgg { id: string; label: string; group: string; charts: number; filled: number; wins: number; losses: number; expired: number; winRate: number | null; expectancyR: number | null; profitFactor: number | null; byTf: Record<string, { filled: number; winRate: number | null; expectancyR: number | null }>; adoptable: boolean }
export interface LabRow { asset_key: string; timeframe: string; variant: string; filled: number | null; wins: number | null; losses: number | null; expired: number | null; expectancy_r: number | string | null; profit_factor: number | string | null; updated_at: string }

/** Pure: pool engine_lab rows per variant (big charts weigh more). */
export function aggregate(rows: LabRow[], variants: LabVariant[]): VariantAgg[] {
  return variants.map((v) => {
    const rs = rows.filter((r) => r.variant === v.id);
    const filled = rs.reduce((s, r) => s + (r.filled ?? 0), 0);
    const wins = rs.reduce((s, r) => s + (r.wins ?? 0), 0);
    const losses = rs.reduce((s, r) => s + (r.losses ?? 0), 0);
    const expired = rs.reduce((s, r) => s + (r.expired ?? 0), 0);
    const expR = filled ? rs.reduce((s, r) => s + (Number(r.expectancy_r ?? 0) * (r.filled ?? 0)), 0) / filled : null;
    const byTf: VariantAgg["byTf"] = {};
    for (const tf of ["1h", "4h", "1d"]) {
      const t = rs.filter((r) => r.timeframe === tf);
      const f = t.reduce((s, r) => s + (r.filled ?? 0), 0);
      const w = t.reduce((s, r) => s + (r.wins ?? 0), 0);
      const l = t.reduce((s, r) => s + (r.losses ?? 0), 0);
      byTf[tf] = { filled: f, winRate: w + l ? Math.round((100 * w) / (w + l)) : null, expectancyR: f ? +(t.reduce((s, r) => s + Number(r.expectancy_r ?? 0) * (r.filled ?? 0), 0) / f).toFixed(2) : null };
    }
    const grossWin = rs.reduce((s, r) => s + (Number(r.profit_factor ?? 0) > 0 && r.losses ? Number(r.profit_factor) * r.losses : 0), 0);
    return { id: v.id, label: v.label, group: v.group, charts: rs.length, filled, wins, losses, expired, winRate: wins + losses ? Math.round((100 * wins) / (wins + losses)) : null, expectancyR: expR == null ? null : +expR.toFixed(2), profitFactor: losses ? +(grossWin / losses).toFixed(2) : null, byTf, adoptable: !!v.patch };
  });
}

// Guardrails for adopting a rule automatically.
export const ADOPT = {
  /** Charts re-tested under the current rules before anything may change (the Lab covers 120: 40 coins x 3 timeframes). */
  minCharts: 90,
  /** Trades the live rules must have produced in those charts, and the share of that a variant must keep. */
  minProdTrades: 150, minShareOfProd: 0.5, minVariantTrades: 100,
  /** Expectancy gain per trade, in R, and the most win rate a variant may give up for it. */
  minGainR: 0.05, maxWinRateDrop: 5,
  /** Hours between two automatic changes (a full re-test takes about two hours; this leaves margin). */
  minHoursBetween: 48,
} as const;

/**
 * Pure: should the Lab adopt a rule now? Compares each adoptable variant with production over charts re-tested since
 * the last change, and returns the single best one that passes every guardrail (one change at a time), or null.
 */
export function decideAdoption(aggs: VariantAgg[], variants: LabVariant[], o: { charts: number; hoursSinceChange: number }): { variant: LabVariant; gainR: number; prod: VariantAgg; agg: VariantAgg } | null {
  const prod = aggs.find((a) => a.id === "production");
  if (!prod || prod.expectancyR == null || o.charts < ADOPT.minCharts || o.hoursSinceChange < ADOPT.minHoursBetween || prod.filled < ADOPT.minProdTrades) return null;
  let best: { variant: LabVariant; gainR: number; prod: VariantAgg; agg: VariantAgg } | null = null;
  for (const a of aggs) {
    const v = variants.find((x) => x.id === a.id);
    if (!v?.patch || a.expectancyR == null) continue;
    if (a.filled < Math.max(ADOPT.minVariantTrades, prod.filled * ADOPT.minShareOfProd)) continue;
    if (a.winRate != null && prod.winRate != null && a.winRate < prod.winRate - ADOPT.maxWinRateDrop) continue;
    const gain = +(a.expectancyR - prod.expectancyR).toFixed(2);
    if (gain < ADOPT.minGainR) continue;
    if (!best || gain > best.gainR) best = { variant: v, gainR: gain, prod, agg: a };
  }
  return best;
}

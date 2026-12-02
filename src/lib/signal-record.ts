// Stage 59 - the past win rate shown under every Telegram call: how this coin's earlier signals in the same
// direction went. Two sources, both honest about their size:
//   1. Engine backtest on this exact chart (coin + timeframe), long and short counted apart. Computed by the screener
//      at the moment the call is made and stored in the call itself, so it never changes afterwards.
//   2. Live calls: earlier calls this app really sent for the same coin and direction, graded from the candles
//      (the signals ledger). Small at first; it grows with every graded call.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { EngineRecord } from "@/lib/market/categorize";
import { esc } from "@/lib/telegram";

export interface SideRecord { n: number; winRate: number | null; avgR: number | null }
/** Stored in signals.payload.record when the call is made. */
export interface SignalRecord { tf: string; n: number; winRate: number | null; expectancyR: number | null; side: SideRecord | null }
/** Added at send time from the ledger. */
export interface LiveRecord { decided: number; wins: number; stops: number; winRate: number | null; avgR: number | null }

/** Fewer graded trades than this and a percentage means little: the line says "too few to grade" instead. */
export const MIN_BACKTEST = 5;

export function recordFrom(r: EngineRecord | null | undefined, side: "LONG" | "SHORT", tf: string): SignalRecord | null {
  if (!r) return null;
  return { tf, n: r.n, winRate: r.winRate, expectancyR: r.expectancyR, side: r.sides?.[side] ?? null };
}

const WIN = new Set(["tp1", "tp2", "tp3"]);
const DECIDED = new Set(["tp1", "tp2", "tp3", "stop", "expired"]);
const r2 = (x: number) => Math.round(x * 100) / 100;

/** Pure: grade a list of outcomes the same way as the Track record (wins = TP1 or better; win rate = wins vs stops). */
export function liveStats(rows: { outcome: string | null; r: number | null }[]): LiveRecord {
  const d = rows.filter((x) => x.outcome && DECIDED.has(x.outcome) && x.r != null);
  const wins = d.filter((x) => WIN.has(x.outcome!)).length;
  const stops = d.filter((x) => x.outcome === "stop").length;
  return { decided: d.length, wins, stops, winRate: wins + stops ? Math.round((100 * wins) / (wins + stops)) : null, avgR: d.length ? r2(d.reduce((a, x) => a + Number(x.r), 0) / d.length) : null };
}

/** Earlier calls actually sent for this coin and direction (any timeframe), graded. null when the ledger cannot be read. */
export async function liveRecordFor(sb: SupabaseClient, sig: { id: string; coingecko_id: string; side: string; kind: string; created_at: string }): Promise<LiveRecord | null> {
  const { data: past, error } = await sb.from("signals").select("id").eq("coingecko_id", sig.coingecko_id).eq("side", sig.side).eq("kind", sig.kind)
    .not("broadcast_at", "is", null).lt("created_at", sig.created_at).neq("id", sig.id).order("created_at", { ascending: false }).limit(200);
  if (error) return null;
  if (!past?.length) return { decided: 0, wins: 0, stops: 0, winRate: null, avgR: null };
  const { data: out, error: e2 } = await sb.from("signal_outcomes").select("signal_id, outcome, r_multiple").in("signal_id", past.map((p: { id: string }) => p.id));
  if (e2) return null;
  return liveStats((out ?? []).map((o: { outcome: string; r_multiple: number | null }) => ({ outcome: o.outcome, r: o.r_multiple == null ? null : Number(o.r_multiple) })));
}

const sgn = (x: number) => `${x > 0 ? "+" : ""}${x}`;

/** The Telegram line, or "" when there is nothing to say. */
export function recordLine(symbol: string, side: "LONG" | "SHORT", rec: SignalRecord | null | undefined, live: LiveRecord | null | undefined): string {
  const word = side === "LONG" ? "long" : "short";
  const parts: string[] = [];
  const s = rec?.side;
  if (s && s.n >= MIN_BACKTEST && s.winRate != null) parts.push(`${s.winRate}% of past ${word} signals on this ${rec!.tf} chart won (${s.n} trades${s.avgR != null ? `, ${sgn(s.avgR)}R avg` : ""}, engine backtest)`);
  else if (s) parts.push(`only ${s.n} past ${word} signal${s.n === 1 ? "" : "s"} on this ${rec!.tf} chart, too few to grade`);
  if (live && live.decided > 0) parts.push(`live ${word} calls on ${symbol}: ${live.wins} won, ${live.stops} stopped${live.decided - live.wins - live.stops > 0 ? `, ${live.decided - live.wins - live.stops} expired` : ""}${live.winRate != null ? ` (${live.winRate}% win rate)` : ""}`);
  else if (live && rec) parts.push(`first live ${word} call on ${symbol}`);
  return parts.length ? `\n📊 <b>Win rate, ${esc(symbol)} ${side}</b>: ${esc(parts.join("; "))}.` : "";
}

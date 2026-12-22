// Stage 61 - no repeat calls. Pure, so it can be tested offline.
// A Confirmed call that ended (stop, TP1, time) could be confirmed again on the very next scan while its chart still
// looked the same. Now the same coin, timeframe and direction gets one call per window, and a call whose move already
// ran to TP1 or the stop before it could be sent is dropped.
import type { WatchItem } from "./categorize";

/** Hours before the same coin, timeframe and direction may be called again. */
export const REPEAT_HOURS: Record<string, number> = { "1h": 12, "4h": 48, "1d": 240 };

interface S { side: "LONG" | "SHORT"; takeProfits: { price: number }[]; stopLosses: { price: number }[] }
export function repeatBlock(s: S, livePrice: number, tf: string, last: { side: string; created_at: string }[], now = Date.now()): WatchItem | null {
  const hours = REPEAT_HOURS[tf] ?? 24;
  const prev = last.filter((x) => x.side === s.side).map((x) => Date.parse(x.created_at)).filter((t) => now - t < hours * 3_600_000);
  if (prev.length) {
    const left = Math.ceil(hours - (now - Math.max(...prev)) / 3_600_000);
    return { what: `Already called this ${s.side.toLowerCase()} recently`, why: `One ${s.side.toLowerCase()} call per coin and timeframe every ${hours} hours, so the same move is not called twice.`, needs: `About ${left} more hour${left === 1 ? "" : "s"}, or a setup the other way.` };
  }
  const long = s.side === "LONG", tp1 = s.takeProfits[0]?.price, sl = s.stopLosses[0]?.price;
  if (tp1 != null && (long ? livePrice >= tp1 : livePrice <= tp1)) return { what: "The move already reached TP1", why: "Price ran to the first target before a call could go out. Chasing it now is a different trade.", needs: "A new setup after the next candles close." };
  if (sl != null && (long ? livePrice <= sl : livePrice >= sl)) return { what: "Price is already past the stop", why: "The setup failed before a call could go out.", needs: "A new setup after the next candles close." };
  return null;
}

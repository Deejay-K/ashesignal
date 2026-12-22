// Live engine configuration: gate thresholds adopted from the Engine Lab, stored in engine_config and
// applied process-wide (cached 5 minutes). Without Supabase the defaults stay in force.

import { supabaseAdmin } from "@/lib/supabase/admin";
import { DEFAULT_GATES, setRuntimeGates, type GateOptions } from "@/lib/ta/analysis";

/** Stage 60: the on/off rules the Engine Lab tests one at a time. */
export const RULE_SWITCHES = ["lean", "withTrend", "deviation", "retest", "rangeMode"] as const;

export interface EngineConfigRow { key: string; value: Record<string, unknown>; note: string | null; updated_at: string; updated_by: string | null }

let loadedAt = 0;
let cache: Partial<GateOptions> = {};

/** Load adopted gates once per 5 minutes and push them into the analysis module. Safe to call anywhere server-side. */
export function invalidateEngineConfig() { loadedAt = 0; }

export async function ensureEngineConfig(): Promise<Required<GateOptions>> {
  if (Date.now() - loadedAt < 5 * 60_000) return { ...DEFAULT_GATES, ...cache };
  loadedAt = Date.now();
  const sb = supabaseAdmin();
  if (!sb) return DEFAULT_GATES;
  try {
    const { data } = await sb.from("engine_config").select("value").eq("key", "gates").maybeSingle();
    cache = sanitize(data?.value ?? {});
    setRuntimeGates(cache);
  } catch { /* keep previous */ }
  return { ...DEFAULT_GATES, ...cache };
}

export function sanitize(v: Record<string, unknown>): Partial<GateOptions> {
  const out: Partial<GateOptions> = {};
  type NumKey = "band" | "volMin" | "stretchMax" | "tp1Min" | "tp2Min" | "slMinAtr" | "slBufAtr" | "trendStretch";
  const num = (k: NumKey, lo: number, hi: number) => { const x = Number(v[k]); if (Number.isFinite(x) && x >= lo && x <= hi) out[k] = x; };
  // Stage 60: rule switches and BTC's role.
  for (const k of RULE_SWITCHES) if (typeof v[k] === "boolean") out[k] = v[k] as boolean;
  if (v.btcMode === "block" || v.btcMode === "dial" || v.btcMode === "off") out.btcMode = v.btcMode;
  if (v.plan === "trend" || v.plan === "classic") out.plan = v.plan;
  num("trendStretch", 0, 4);
  num("band", 10, 90); num("volMin", 0, 3); num("stretchMax", 0.5, 6); num("tp1Min", 0.3, 3); num("tp2Min", 0.5, 5); num("slMinAtr", 0.5, 3); num("slBufAtr", 0.1, 1.5);
  return out;
}

export function isAdminEmail(email?: string | null): boolean {
  const list = (process.env.ADMIN_EMAILS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return !!email && list.includes(email.toLowerCase());
}

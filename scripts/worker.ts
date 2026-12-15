/* eslint-disable @typescript-eslint/no-explicit-any */
// Stage 58 - the 5-minute worker, run inside GitHub Actions instead of on Vercel.
//
// Before: GitHub Actions called ~20 cron URLs on the Vercel app every 5 minutes, so all the heavy work (screener,
// grading, backtests) ran on Vercel and used up the Hobby plan's 4 hours of CPU a month (the account
// was paused). Now the same job code runs here, on GitHub's machine (free and unlimited for a public repo), and
// talks to Supabase and Telegram directly. Vercel only serves the website and the bot's buttons.
//
// Each step is the exact route handler the website used to run (same code, same budgets), called in-process.
// Steps that only need to run hourly or daily remember their last run in api_cache. A failing step never stops the
// others. Build and run (the workflow does this):
//   npx esbuild scripts/worker.ts --bundle --platform=node --target=node20 --tsconfig=tsconfig.json --outfile=.worker/worker.cjs
//   node .worker/worker.cjs            (or: node .worker/worker.cjs screen deliver   to run only some steps)

import "./worker-env";
import { supabaseAdmin } from "@/lib/supabase/admin";
import * as resolve from "@/app/api/cron/resolve/route";
import * as alerts from "@/app/api/cron/alerts/route";
import * as signals from "@/app/api/cron/signals/route";
import * as followups from "@/app/api/cron/followups/route";
import * as snapshot from "@/app/api/cron/snapshot/route";
import * as briefing from "@/app/api/cron/briefing/route";
import * as liquidity from "@/app/api/cron/liquidity/route";
import * as whales from "@/app/api/cron/whales/route";
import * as screen from "@/app/api/cron/screen/route";
import * as deliver from "@/app/api/cron/deliver/route";
import * as settle from "@/app/api/cron/settle/route";
import * as announce from "@/app/api/cron/announce/route";
import * as spec from "@/app/api/cron/spec/route";
import * as spot from "@/app/api/cron/spot/route";
import * as plan from "@/app/api/cron/plan/route";
import * as digest from "@/app/api/cron/digest/route";
import * as lab from "@/app/api/cron/lab/route";
import * as review from "@/app/api/cron/review/route";
import * as recap from "@/app/api/cron/recap/route";
import * as watchdog from "@/app/api/cron/watchdog/route";

// Stage 60.1: count this run's Supabase traffic (requests and bytes received), printed at the end of every run so the
// effect on Supabase's monthly egress and log quotas can be read straight from the GitHub log.
const dbUse = { requests: 0, bytes: 0, byStep: new Map<string, { requests: number; bytes: number }>() };
let currentStep = "start";
{
  const base = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/$/, "");
  const realFetch = globalThis.fetch;
  if (base) globalThis.fetch = (async (input: any, init?: any) => {
    const res = await realFetch(input, init);
    const url = typeof input === "string" ? input : input?.url ?? String(input);
    if (url.startsWith(base)) {
      const len = Number(res.headers.get("content-length") ?? NaN);
      const bytes = Number.isFinite(len) ? len : (await res.clone().arrayBuffer().catch(() => new ArrayBuffer(0))).byteLength;
      dbUse.requests++; dbUse.bytes += bytes;
      const s = dbUse.byStep.get(currentStep) ?? { requests: 0, bytes: 0 }; s.requests++; s.bytes += bytes; dbUse.byStep.set(currentStep, s);
    }
    return res;
  }) as typeof fetch;
}

type Handler = (req: any) => Promise<Response>;
interface Step { name: string; label: string; run: Handler; /** Minutes between runs; 0 = every tick. */ every?: number; /** Seconds this step may take before the worker moves on. */ limit?: number }

// Same order as the old workflow: signals are found, then sent, then graded.
export const STEPS: Step[] = [
  { name: "resolve", label: "Resolve setups and signals", run: resolve.GET, every: 10 },
  { name: "alerts", label: "Evaluate alerts", run: alerts.GET },
  { name: "signals", label: "Log engine signals", run: signals.GET },
  { name: "followups", label: "Telegram follow-ups (Confirmed Trades)", run: followups.GET },
  { name: "snapshot", label: "Portfolio snapshots", run: snapshot.GET, every: 60 },
  { name: "briefing", label: "AI market briefing", run: briefing.GET, every: 60 },
  { name: "liquidity", label: "DEX liquidity snapshot", run: liquidity.GET, every: 25 },
  { name: "whales", label: "Whale scan", run: whales.GET },
  { name: "screen", label: "Screener (Confirmed Trades)", run: screen.GET },
  { name: "deliver", label: "Deliver queued signals", run: deliver.GET },
  { name: "settle", label: "Grade finished signals", run: settle.GET, every: 15 },
  { name: "announce", label: "Announce the latest update", run: announce.GET, every: 30 },
  { name: "spec", label: "Speculative opportunities", run: spec.GET, every: 10 },
  { name: "spot", label: "Spot investment picks", run: spot.GET, every: 60 },
  { name: "plan", label: "Morning plan", run: plan.GET, every: 20 },
  { name: "digest", label: "Daily digest", run: digest.GET, every: 20 },
  { name: "lab", label: "Engine lab", run: lab.GET },
  { name: "review", label: "Weekly review", run: review.GET, every: 20 },
  { name: "recap", label: "Weekly public recap", run: recap.GET, every: 30 },
  { name: "watchdog", label: "Watchdog (daily health alert)", run: watchdog.GET, every: 24 * 60 - 10 },
];

const short = (s: string, n = 600) => (s.length > n ? `${s.slice(0, n)}... (${s.length} chars)` : s);

// Stage 60.1: every step's last run lives in ONE api_cache row ("worker:last"), read once and written once per tick
// (it used to be one read per step per tick, which added to Supabase's request logs).
const MARKS_KEY = "worker:last";
async function loadMarks(): Promise<Record<string, number>> {
  const sb = supabaseAdmin();
  if (!sb) return {};
  const { data } = await sb.from("api_cache").select("value").eq("key", MARKS_KEY).maybeSingle();
  const v = (data?.value ?? {}) as Record<string, number>;
  if (Object.keys(v).length) return v;
  // First run after the update: carry over the old one-row-per-step markers once.
  const { data: old } = await sb.from("api_cache").select("key, fetched_at").like("key", "worker:last:%");
  return Object.fromEntries((old ?? []).map((r: { key: string; fetched_at: string }) => [r.key.slice("worker:last:".length), Date.parse(r.fetched_at)]));
}
async function saveMarks(marks: Record<string, number>): Promise<void> {
  const sb = supabaseAdmin();
  if (!sb) return;
  await sb.from("api_cache").upsert({ key: MARKS_KEY, value: marks, fetched_at: new Date().toISOString() }).then(() => null, () => null);
}

/** Runs one step like Vercel did: a GET request with the cron secret. Never throws. */
export async function runStep(s: Step, base: string): Promise<{ name: string; status: number | string; ms: number; body: string }> {
  const t0 = Date.now();
  const url = `${base}/api/cron/${s.name}?secret=${encodeURIComponent(process.env.CRON_SECRET ?? "")}`;
  const req = Object.assign(new Request(url, { headers: { authorization: `Bearer ${process.env.CRON_SECRET ?? ""}` } }), { nextUrl: new URL(url) });
  const limitMs = (s.limit ?? 75) * 1000;
  try {
    const res = await Promise.race([
      s.run(req),
      new Promise<never>((_, no) => setTimeout(() => no(new Error(`still running after ${limitMs / 1000}s, moving on (it finishes in the background)`)), limitMs)),
    ]);
    const text = await res.text().catch(() => "");
    return { name: s.name, status: res.status, ms: Date.now() - t0, body: text };
  } catch (e) {
    return { name: s.name, status: "error", ms: Date.now() - t0, body: String((e as Error)?.stack ?? e).slice(0, 800) };
  }
}

async function main() {
  const only = process.argv.slice(2);
  const base = (process.env.NEXT_PUBLIC_SITE_URL || "https://example.invalid").replace(/\/$/, "");
  const missing = ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "CRON_SECRET", "TELEGRAM_BOT_TOKEN"].filter((k) => !process.env[k]);
  if (missing.length) console.log(`::warning::Missing GitHub secrets: ${missing.join(", ")}. Add them in GitHub: Settings, Secrets and variables, Actions (see docs/SETUP.md section 60).`);
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) { console.log("::error::Cannot run without the Supabase secrets."); process.exit(1); }
  const t0 = Date.now();
  const summary: string[] = [];
  const marks = only.length ? {} : await loadMarks();
  // Stage 60.1: cron-job.org and GitHub's own timer can both start a run for the same 5 minutes. The second one does
  // nothing (it used to repeat every job, doubling the database traffic).
  const lastTick = Number(marks.__tick ?? 0);
  if (!only.length && Date.now() - lastTick < 4 * 60_000 && process.env.WORKER_FORCE !== "1") {
    console.log(`Another run started ${Math.round((Date.now() - lastTick) / 1000)}s ago; nothing to do this time.`);
    process.exit(0);
  }
  if (!only.length) { marks.__tick = Date.now(); await saveMarks(marks); }
  for (const s of STEPS) {
    if (only.length && !only.includes(s.name)) continue;
    if (!only.length && s.every) {
      const since = (Date.now() - Number(marks[s.name] ?? 0)) / 60_000;
      if (since < s.every) { summary.push(`skip  ${s.name} (ran ${Math.round(since)} min ago)`); continue; }
    }
    currentStep = s.name;
    console.log(`::group::${s.label} (${s.name})`);
    const r = await runStep(s, base);
    console.log(`HTTP ${r.status} in ${(r.ms / 1000).toFixed(1)}s`);
    console.log(short(r.body, 3000));
    console.log("::endgroup::");
    if (s.every && r.status === 200) marks[s.name] = Date.now();
    const bad = r.status !== 200;
    if (bad) console.log(`::warning::${s.label}: ${r.status} ${short(r.body.replace(/\s+/g, " "), 300)}`);
    summary.push(`${bad ? "FAIL" : "ok  "}  ${s.name.padEnd(10)} ${String(r.status).padEnd(5)} ${(r.ms / 1000).toFixed(1)}s`);
  }
  currentStep = "end";
  if (!only.length) await saveMarks(marks);
  const kb = (b: number) => `${(b / 1024).toFixed(0)} KB`;
  summary.push(`\nSupabase this run: ${dbUse.requests} requests, ${kb(dbUse.bytes)} received`);
  for (const [k, v] of [...dbUse.byStep].sort((a, b) => b[1].bytes - a[1].bytes).slice(0, 8)) summary.push(`  ${k.padEnd(10)} ${String(v.requests).padStart(4)} requests ${kb(v.bytes).padStart(8)}`);
  console.log(`\nWorker finished in ${((Date.now() - t0) / 1000).toFixed(0)}s\n${summary.join("\n")}`);
  // Steps may leave timers or sockets open; the tick is over.
  process.exit(0);
}

if (!process.env.WORKER_NO_MAIN) main().catch((e) => { console.error(e); process.exit(1); });

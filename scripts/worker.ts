/* eslint-disable @typescript-eslint/no-explicit-any */
// Stage 58 - the 5-minute worker, run inside GitHub Actions instead of on Vercel.
//
// Before: GitHub Actions called ~20 cron URLs on the Vercel app every 5 minutes, so all the heavy work (screener,
// stock scan, grading, backtests) ran on Vercel and used up the Hobby plan's 4 hours of CPU a month (the account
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
import * as stocks from "@/app/api/cron/stocks/route";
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

type Handler = (req: any) => Promise<Response>;
interface Step { name: string; label: string; run: Handler; /** Minutes between runs; 0 = every tick. */ every?: number; /** Seconds this step may take before the worker moves on. */ limit?: number }

// Same order as the old workflow: signals are found, then sent, then graded.
export const STEPS: Step[] = [
  { name: "resolve", label: "Resolve setups and signals", run: resolve.GET },
  { name: "alerts", label: "Evaluate alerts", run: alerts.GET },
  { name: "signals", label: "Log engine signals", run: signals.GET },
  { name: "followups", label: "Telegram follow-ups (Confirmed Trades)", run: followups.GET },
  { name: "snapshot", label: "Portfolio snapshots", run: snapshot.GET },
  { name: "briefing", label: "AI market briefing", run: briefing.GET, every: 60 },
  { name: "liquidity", label: "DEX liquidity snapshot", run: liquidity.GET },
  { name: "whales", label: "Whale scan", run: whales.GET },
  { name: "screen", label: "Screener (Confirmed Trades)", run: screen.GET },
  { name: "deliver", label: "Deliver queued signals", run: deliver.GET },
  { name: "stocks", label: "Stock calls", run: stocks.GET },
  { name: "settle", label: "Grade finished signals", run: settle.GET },
  { name: "announce", label: "Announce the latest update", run: announce.GET },
  { name: "spec", label: "Speculative opportunities", run: spec.GET },
  { name: "spot", label: "Spot investment picks", run: spot.GET },
  { name: "plan", label: "Morning plan", run: plan.GET },
  { name: "digest", label: "Daily digest", run: digest.GET },
  { name: "lab", label: "Engine lab", run: lab.GET },
  { name: "review", label: "Weekly review", run: review.GET },
  { name: "recap", label: "Weekly public recap", run: recap.GET },
  { name: "watchdog", label: "Watchdog (daily health alert)", run: watchdog.GET, every: 24 * 60 - 10 },
];

const short = (s: string, n = 600) => (s.length > n ? `${s.slice(0, n)}... (${s.length} chars)` : s);

async function lastRun(name: string): Promise<number> {
  const sb = supabaseAdmin();
  if (!sb) return 0;
  const { data } = await sb.from("api_cache").select("fetched_at").eq("key", `worker:last:${name}`).maybeSingle();
  return data ? Date.parse(data.fetched_at) : 0;
}
async function markRun(name: string): Promise<void> {
  const sb = supabaseAdmin();
  if (!sb) return;
  await sb.from("api_cache").upsert({ key: `worker:last:${name}`, value: { at: new Date().toISOString() }, fetched_at: new Date().toISOString() }).then(() => null, () => null);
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
  for (const s of STEPS) {
    if (only.length && !only.includes(s.name)) continue;
    if (!only.length && s.every) {
      const since = (Date.now() - (await lastRun(s.name))) / 60_000;
      if (since < s.every) { summary.push(`skip  ${s.name} (ran ${Math.round(since)} min ago)`); continue; }
    }
    console.log(`::group::${s.label} (${s.name})`);
    const r = await runStep(s, base);
    console.log(`HTTP ${r.status} in ${(r.ms / 1000).toFixed(1)}s`);
    console.log(short(r.body, 3000));
    console.log("::endgroup::");
    if (s.every && r.status === 200) await markRun(s.name);
    const bad = r.status !== 200;
    if (bad) console.log(`::warning::${s.label}: ${r.status} ${short(r.body.replace(/\s+/g, " "), 300)}`);
    summary.push(`${bad ? "FAIL" : "ok  "}  ${s.name.padEnd(10)} ${String(r.status).padEnd(5)} ${(r.ms / 1000).toFixed(1)}s`);
  }
  console.log(`\nWorker finished in ${((Date.now() - t0) / 1000).toFixed(0)}s\n${summary.join("\n")}`);
  // Steps may leave timers or sockets open; the tick is over.
  process.exit(0);
}

if (!process.env.WORKER_NO_MAIN) main().catch((e) => { console.error(e); process.exit(1); });

"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";
import { Empty, Section } from "@/components/ui";
import PushToggle from "@/components/PushToggle";
import ThemePicker from "@/components/ThemePicker";
import VenuePicker from "@/components/VenuePicker";
import ExchangePanel from "@/components/ExchangePanel";
import RiskLimits from "@/components/RiskLimits";
import DiscordSettings from "@/components/DiscordSettings";
import TelegramSettings from "@/components/TelegramSettings";
import NotifyPrefs from "@/components/NotifyPrefs";
import NicknameSetting from "@/components/NicknameSetting";

export default function AccountPage() {
  const sb = supabaseBrowser();
  const router = useRouter();
  const [email, setEmail] = useState<string | null | undefined>(undefined);
  const [userId, setUserId] = useState("");
  const [counts, setCounts] = useState<{ watch: number; setups: number; alerts: number } | null>(null);

  useEffect(() => {
    if (!sb) return setEmail(null);
    sb.auth.getUser().then(async ({ data }) => {
      setEmail(data.user?.email ?? null);
      setUserId(data.user?.id ?? "");
      if (!data.user) return;
      const [w, s, a] = await Promise.all([fetch("/api/me/watchlist").then((r) => r.json()), fetch("/api/me/setups").then((r) => r.json()), fetch("/api/me/alerts").then((r) => r.json())]);
      setCounts({ watch: w.items?.length ?? 0, setups: s.setups?.length ?? 0, alerts: a.alerts?.length ?? 0 });
    });
  }, [sb]);

  if (email === undefined) return <div className="h-32 animate-pulse rounded-lg bg-bg-3" />;
  const venueSection = (
    <Section title="Active exchange" right={<Link href="/glossary#active-exchange" className="link text-xs">what this changes</Link>}>
      <VenuePicker />
      <p className="mt-2 text-xs text-fg-3">Charts, analysis, setups, Discover lists, the price board and trade links all follow the active exchange; coins it does not list fall back to the next exchange automatically. Saved on this device and synced to your account when signed in. Switch any time here or from the More menu.</p>
    </Section>
  );
  const themeSection = (
    <Section title="Theme">
      <ThemePicker />
      <p className="mt-2 text-xs text-fg-3">Saved on this device; synced to your account when signed in.</p>
    </Section>
  );
  if (!sb) return <div className="mx-auto max-w-2xl space-y-4"><Empty>Accounts are not configured on this deployment (docs/SETUP.md step 3).</Empty>{venueSection}{themeSection}</div>;
  if (!email)
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <Section title="Not signed in">
          <p className="text-sm text-fg-2">You are in <b>guest mode</b>. Watchlist and risk profile live in this browser only; setups and alerts are not saved.</p>
          <Link href="/login" className="btn mt-3 inline-block text-sm">Sign in</Link>
        </Section>
        {venueSection}
        {themeSection}
      </div>
    );
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex items-center gap-3">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-mint text-xl font-bold text-[color:var(--on-accent)]">{email[0].toUpperCase()}</span>
        <div>
          <h1 className="text-xl font-bold">Signed in</h1>
          <p className="text-sm text-fg-2">{email}</p>
        </div>
        <button className="btn-ghost ml-auto" onClick={async () => { await sb.auth.signOut(); router.push("/"); router.refresh(); }}>Sign out</button>
      </div>
      <div className="num grid grid-cols-3 gap-3">
        {[["Watchlist", counts?.watch, "/watchlist"], ["Saved setups", counts?.setups, "/setups"], ["Alerts", counts?.alerts, "/alerts"]].map(([k, v, href]) => (
          <Link key={String(k)} href={String(href)} className="card p-3 hover:border-mint"><div className="text-[11px] uppercase tracking-wider text-fg-3">{k}</div><div className="text-lg font-semibold">{v ?? "…"}</div></Link>
        ))}
      </div>
      <p className="text-sm text-fg-2">New here? The <Link href="/glossary" className="link">glossary</Link> explains every label in the app.</p>
      <Section title="Public nickname">
        {userId ? <NicknameSetting userId={userId} /> : null}
      </Section>
      {venueSection}
      <Section title="Exchange connections (read-only)">
        <p className="mb-2 text-xs text-fg-3">Connect the exchanges you use. Keys are verified read-only, encrypted at rest and only ever used to read balances and trade history; AsheSignal never places orders. Balances and realized P&L show on the Portfolio page.</p>
        <ExchangePanel />
      </Section>
      {themeSection}
      <Section title="Risk limits (portfolio heat)">
        <RiskLimits />
      </Section>
      <Section title="Notifications">
        <PushToggle />
        <div className="mt-3 border-t border-border pt-3"><NotifyPrefs /></div>
      </Section>
      <Section title="Telegram bot">
        <TelegramSettings />
      </Section>
      <Section title="Discord">
        <DiscordSettings />
      </Section>
      <Section title="Synced to this account">
        <ul className="list-disc space-y-1 pl-5 text-sm text-fg-2">
          <li>Watchlist (merged with your guest list on first sign-in)</li>
          <li>Saved setups and their outcomes - auto-resolved against live price every few minutes</li>
          <li>Risk profile on the Risk page (balance, risk %, exposure, leverage)</li>
          <li>Alerts and notification preferences</li>
          <li>Wallets (public addresses) and portfolio history</li>
          <li>Multiple watchlists, private token notes, default chart timeframe & overlays</li>
        </ul>
      </Section>
    </div>
  );
}

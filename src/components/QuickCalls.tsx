"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense } from "react";

// Stage 59: the pages people open most, one tap away from every page (under the header, on phone and desktop).
// Plain links: no data to load, so it costs nothing to show everywhere.
const LINKS = [
  { href: "/opportunities?cat=confirmed", match: (p: string, cat: string | null) => p === "/opportunities" && (cat ?? "confirmed") === "confirmed", icon: "✅", label: "Confirmed Trades" },
  { href: "/stocks", match: (p: string) => p === "/stocks" || p.startsWith("/stocks/"), icon: "📈", label: "Stocks" },
  { href: "/plan", match: (p: string) => p === "/plan", icon: "🗓", label: "Today's plan" },
  { href: "/track-record", match: (p: string) => p.startsWith("/track-record"), icon: "🏆", label: "Track record" },
  { href: "/setups", match: (p: string) => p.startsWith("/setups"), icon: "📓", label: "My journal" },
];

function Bar() {
  const path = usePathname();
  const cat = useSearchParams().get("cat");
  if (path.startsWith("/login")) return null;
  return (
    <nav className="quick-calls" aria-label="Quick links">
      <div className="quick-calls-inner">
        {LINKS.map((l) => (
          <Link key={l.href} href={l.href} className={`quick-chip ${l.match(path, cat) ? "quick-chip-active" : ""}`}>
            <span aria-hidden="true">{l.icon}</span>{l.label}
          </Link>
        ))}
      </div>
    </nav>
  );
}

export default function QuickCalls() {
  return <Suspense fallback={null}><Bar /></Suspense>;
}

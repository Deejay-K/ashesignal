"use client";

import Link from "next/link";
import BrandLogo from "./BrandLogo";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { fmtUsd } from "@/lib/format";
import AuthMenu from "./AuthMenu";
import ThemePicker from "./ThemePicker";
import VenuePicker from "./VenuePicker";
import SubNav from "./SubNav";

import { NAV_GROUPS, NAV_ALL, groupFor, sectionsOf, ADVANCED } from "@/lib/nav";

interface SearchRes {
  isAddress: boolean;
  coins: { id: string; name: string; symbol: string; market_cap_rank: number | null; thumb?: string }[];
  pairs: { chainId: string; pairAddress: string; base: { address: string; symbol: string; name: string }; quote: string; priceUsd: number | null; liquidityUsd: number | null }[];
}

export default function Nav() {
  const path = usePathname();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [res, setRes] = useState<SearchRes | null>(null);
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [more, setMore] = useState<string | null>(null);
  // A menu opens on hover and stays while the mouse is on the label or the panel (leaving closes it after a short
  // grace period, so a slip of the mouse does not shut it). Clicking the label pins it open until the user picks a
  // page, clicks elsewhere or presses Escape.
  const [pinned, setPinned] = useState<string | null>(null);
  const closeT = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelClose = () => { if (closeT.current) { clearTimeout(closeT.current); closeT.current = null; } };
  const hoverIn = (id: string) => { cancelClose(); setMore(id); };
  const hoverOut = (id: string) => { cancelClose(); closeT.current = setTimeout(() => setMore((m) => (m === id ? null : m)), 350); };
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (e.key === "/" && tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") { e.preventDefault(); searchRef.current?.focus(); }
      if (e.key === "Escape") { setOpen(false); setMenu(false); setMore(null); setPinned(null); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (t.current) clearTimeout(t.current);
    if (q.trim().length < 2) {
      setRes(null);
      return;
    }
    t.current = setTimeout(async () => {
      const r = await fetch(`/api/search?q=${encodeURIComponent(q.trim())}`);
      if (r.ok) setRes(await r.json());
    }, 300);
  }, [q]);

  useEffect(() => {
    setMenu(false);
    setMore(null);
    setPinned(null);
  }, [path]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest?.(".nav-group")) { setMore(null); setPinned(null); }
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const go = (href: string) => {
    setOpen(false);
    setQ("");
    router.push(href);
  };
  const isActive = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  // Pages and quick actions that match the query, so the search box doubles as a command palette.
  const ql = q.trim().toLowerCase();
  const pageHits = ql.length >= 2 ? NAV_ALL.filter((p) => p.label.toLowerCase().includes(ql) || p.hint?.toLowerCase().includes(ql) || p.group.toLowerCase().includes(ql)).slice(0, 4) : [];
  const quick = ql.length >= 2 ? [
    { href: "/account", label: "Account and settings", hint: "exchange, theme, notifications, Telegram" },
    { href: "/opportunities?cat=confirmed", label: "Confirmed trades", hint: "setups that passed every gate" },
    { href: "/risk", label: "Size a trade", hint: "position size and risk" },
  ].filter((a) => a.label.toLowerCase().includes(ql) || a.hint.includes(ql)).filter((a) => !pageHits.some((p) => p.href === a.href)).slice(0, 2) : [];
  const hasHits = !!(pageHits.length || quick.length);
  const linkCls = (href: string) => `nav-link ${isActive(href) ? "nav-link-active" : ""}`;

  return (
    <header className="nav-header">
      <div className="nav-inner">
        <Link href="/" className="nav-brand" aria-label="AsheSignal home">
          <BrandLogo size={28} className="nav-logo" />
          <span className="nav-brand-text">AsheSignal</span>
        </Link>

        {/* Desktop / tablet: five hubs; hubs with children open a menu on hover/click */}
        <nav className="nav-links" aria-label="Primary">
          {NAV_GROUPS.map((g) => {
            const active = groupFor(path)?.id === g.id;
            if (!g.items.length) return <Link key={g.id} href={g.href} className={`nav-link ${active ? "nav-link-active" : ""}`}>{g.label}</Link>;
            return (
              <div key={g.id} className="nav-group" onMouseEnter={() => hoverIn(g.id)} onMouseLeave={() => hoverOut(g.id)}>
                <Link href={g.href} className={`nav-link ${active ? "nav-link-active" : ""} ${pinned === g.id ? "nav-link-pinned" : ""}`} aria-haspopup="menu" aria-expanded={more === g.id || pinned === g.id}
                  onClick={(e) => { e.preventDefault(); cancelClose(); if (pinned === g.id) { setPinned(null); setMore(null); } else { setPinned(g.id); setMore(g.id); } }}>{g.label} <span className="nav-caret">▾</span></Link>
                {more === g.id || pinned === g.id ? (
                  <div className="nav-menu-wrap"><div className="nav-menu" role="menu">
                    {sectionsOf(g).map((sec) => {
                      const links = sec.items.map((l) => (
                        <Link key={l.href} href={l.href} role="menuitem" className={`nav-menu-item ${isActive(l.href) ? "nav-link-active" : ""}`}>
                          <span>{l.label}</span>{l.hint ? <span className="nav-menu-hint">{l.hint}</span> : null}
                        </Link>
                      ));
                      // Advanced pages start folded, unless you are on one of them.
                      if (sec.title === ADVANCED) return <details key={sec.title} className="nav-menu-section nav-adv" open={sec.items.some((l) => isActive(l.href))}><summary className="nav-menu-title">{sec.title}</summary>{links}</details>;
                      return (
                        <div key={sec.title ?? "all"} className="nav-menu-section">
                          {sec.title ? <div className="nav-menu-title">{sec.title}</div> : null}
                          {links}
                        </div>
                      );
                    })}
                  </div></div>
                ) : null}
              </div>
            );
          })}
        </nav>

        <div className="nav-search">
          <input
            ref={searchRef}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && res?.isAddress) go(`/scanner?address=${encodeURIComponent(q.trim())}`);
            }}
            placeholder="Coin, page or address  ( / )"
            aria-label="Search"
          />
          {open && ((res && (res.coins.length || res.pairs.length || res.isAddress)) || hasHits) ? (
            <div className="card nav-results">
              {hasHits ? <div className="px-3 pb-1 pt-2 text-[10px] uppercase tracking-wider text-fg-3">Pages</div> : null}
              {[...pageHits, ...quick].map((p) => (
                <button key={p.href} className="nav-result" onMouseDown={() => go(p.href)}>
                  <span className="h-5 w-5 rounded-full bg-bg-3 text-center text-[11px] leading-5 text-fg-3">→</span>
                  <span className="font-medium">{p.label}</span>
                  {p.hint ? <span className="truncate text-xs text-fg-3">{p.hint}</span> : null}
                </button>
              ))}
              {res && res.coins.length && hasHits ? <div className="px-3 pb-1 pt-2 text-[10px] uppercase tracking-wider text-fg-3">Coins</div> : null}
              {res?.isAddress ? (
                <button className="nav-result" onMouseDown={() => go(`/scanner?address=${encodeURIComponent(q.trim())}`)}>
                  Scan address <span className="num text-fg-3">{q.slice(0, 10)}...</span>
                </button>
              ) : null}
              {(res?.coins ?? []).map((c) => (
                <button key={c.id} className="nav-result" onMouseDown={() => go(`/token/${c.id}`)}>
                  {c.thumb ? <img src={c.thumb} alt="" className="h-5 w-5 rounded-full" /> : <span className="h-5 w-5 rounded-full bg-bg-3" />}
                  <span className="font-medium">{c.name}</span>
                  <span className="text-fg-3">{c.symbol}</span>
                  {c.market_cap_rank ? <span className="ml-auto text-xs text-fg-3">#{c.market_cap_rank}</span> : null}
                </button>
              ))}
              {res?.pairs.length ? <div className="px-3 pb-1 pt-2 text-[10px] uppercase tracking-wider text-fg-3">DEX pairs</div> : null}
              {(res?.pairs ?? []).map((p) => (
                <button key={p.pairAddress} className="nav-result" onMouseDown={() => go(`/scanner?address=${p.base.address}`)}>
                  <span className="font-medium">{p.base.symbol}/{p.quote}</span>
                  <span className="pill pill-gray">{p.chainId}</span>
                  <span className="num ml-auto text-xs text-fg-2">{fmtUsd(p.priceUsd)} · liq {fmtUsd(p.liquidityUsd, { compact: true })}</span>
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div className="nav-right">
          <Link href="/account" className={`nav-link nav-settings ${path.startsWith("/account") ? "nav-link-active" : ""}`} aria-label="Account and settings" title="Account, exchange, theme, notifications">⚙</Link>
          <AuthMenu />
          <button className="nav-burger" onClick={() => setMenu((m) => !m)} aria-label="Menu" aria-expanded={menu}>
            <span /><span /><span />
          </button>
        </div>
      </div>

      {menu ? (
        <nav className="nav-sheet" aria-label="All pages">
          {NAV_GROUPS.map((g) => (
            <div key={g.id} className="nav-sheet-group">
              <div className="nav-sheet-title">{g.icon} {g.label}</div>
              {g.items.length ? sectionsOf(g).map((sec) => {
                const links = sec.items.map((l) => <Link key={l.href} href={l.href} className={`nav-sheet-item ${isActive(l.href) ? "nav-link-active" : ""}`}>{l.label}</Link>);
                if (sec.title === ADVANCED) return <details key={sec.title} className="nav-sheet-section nav-adv" open={sec.items.some((l) => isActive(l.href))}><summary className="nav-sheet-sub">{sec.title}</summary>{links}</details>;
                return (
                  <div key={sec.title ?? "all"} className="nav-sheet-section">
                    {sec.title ? <div className="nav-sheet-sub">{sec.title}</div> : null}
                    {links}
                  </div>
                );
              }) : <Link href={g.href} className={`nav-sheet-item ${isActive(g.href) ? "nav-link-active" : ""}`}>{g.label}</Link>}
            </div>
          ))}
          <div className="nav-sheet-group">
            <div className="nav-sheet-title">● Account</div>
            <Link href="/account" className={`nav-sheet-item ${isActive("/account") ? "nav-link-active" : ""}`}>Account & settings</Link>
            <Link href="/?tour=1" className="nav-sheet-item">Take the tour</Link>
            <div className="flex items-center gap-2 px-1 pt-1 text-xs text-fg-3">Exchange <VenuePicker compact /></div>
            <div className="flex items-center gap-2 px-1 pt-1 text-xs text-fg-3">Theme <ThemePicker compact /></div>
          </div>
        </nav>
      ) : null}
      <SubNav path={path} />
    </header>
  );
}

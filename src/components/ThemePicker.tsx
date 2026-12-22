"use client";

import { useEffect, useState } from "react";
import { THEMES, applyTheme, currentTheme } from "@/lib/themes";
import { supabaseBrowser } from "@/lib/supabase/client";

export default function ThemePicker({ compact = false }: { compact?: boolean }) {
  const [t, setT] = useState("foundry");
  useEffect(() => {
    setT(currentTheme());
    const on = () => setT(currentTheme());
    window.addEventListener("theme-change", on);
    return () => window.removeEventListener("theme-change", on);
  }, []);
  const pick = async (id: string) => {
    applyTheme(id);
    setT(id);
    const sb = supabaseBrowser();
    if (sb && (await sb.auth.getUser()).data.user) fetch("/api/me/profile", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ preferences: { theme: id } }) }).catch(() => {});
  };
  if (compact) {
    return (
      <select aria-label="Theme" className="!w-auto !py-1.5 text-xs" value={t} onChange={(e) => pick(e.target.value)}>
        {THEMES.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
    );
  }
  return (
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {THEMES.map((x) => {
        const v = x.vars, on = t === x.id, retro = x.id === "retro95", square = retro || x.id === "terminal" || x.id === "trader";
        const headFg = retro ? "#ffffff" : x.id === "trader" ? "#140d00" : v["--fg"];
        // A small live picture of each theme: page, title strip, card, inner box, a gain, a loss and a button.
        return (
          <button key={x.id} type="button" onClick={() => pick(x.id)} aria-pressed={on} className="theme-pick overflow-hidden text-left" style={{ background: retro ? "#006e6e" : v["--bg"], border: `2px solid ${on ? v["--mint"] : v["--border"]}`, borderRadius: square ? 0 : 12, padding: 10, fontFamily: x.font === "mono" ? "ui-monospace, monospace" : undefined }}>
            <span className="block overflow-hidden" style={{ background: v["--bg-2"], border: `1px solid ${v["--border"]}`, borderRadius: square ? 0 : 8 }}>
              <span className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-sm font-bold" style={{ background: v["--head"], color: headFg }}>{x.name}{on ? <span className="text-xs">in use ✓</span> : null}</span>
              <span className="block p-2.5">
                <span className="block text-xs" style={{ color: v["--fg-2"], minHeight: "2.6em" }}>{x.blurb}</span>
                <span className="mt-2 flex items-center gap-2 px-2 py-1.5 text-xs font-bold" style={{ background: v["--bg-3"], border: `1px solid ${v["--border"]}`, borderRadius: square ? 0 : 6 }}>
                  <span style={{ color: x.id === "trader" ? "#4ade80" : v["--mint"] }}>+2.4%</span><span style={{ color: v["--red"] }}>-1.1%</span><span style={{ color: v["--amber"] }}>watch</span>
                  <span className="ml-auto px-2 py-0.5" style={retro ? { background: "#c3c3c3", color: "#000", boxShadow: "inset -1px -1px 0 #000, inset 1px 1px 0 #fff" } : { background: v["--mint"], color: x.light ? "#fff" : "#04140e", borderRadius: square ? 0 : 5 }}>Button</span>
                </span>
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

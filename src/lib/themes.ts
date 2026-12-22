// Theme registry.
export interface Theme { id: string; name: string; blurb: string; vars: Record<string, string>; font?: "sans" | "mono"; scanlines?: boolean; light?: boolean }

// Every theme sets the same layers, each clearly lighter or darker than the one under it (checked by scripts/theme-selftest.ts):
//   --bg page, --bar header bars, --bg-2 card, --head title strip of a card, --bg-3 box inside a card, --field inputs, --border edges.
// Colours live here only (layout.tsx injects them); the shape of each theme (corners, shadows, title strips) is in themes.css.
export const THEMES: Theme[] = [
  { id: "foundry", name: "Foundry", blurb: "Ashe Foundry default: raised slate panels with mint.", vars: { "--bg": "#080c11", "--bg-2": "#17212c", "--bg-3": "#22303e", "--border": "#3a4d60", "--fg": "#f1f6fa", "--fg-2": "#b9c8d6", "--fg-3": "#95a6b6", "--mint": "#3fcfa3", "--red": "#ff6b85", "--amber": "#f7bd50", "--blue": "#6db4ff", "--violet": "#b79bff", "--bar": "#0f1720", "--head": "#1f2d3b", "--field": "#0c131a", "--tint": "159,176,192", "--mint-dim": "rgba(63,207,163,.18)", "--red-dim": "rgba(255,107,133,.18)", "--amber-dim": "rgba(247,189,80,.18)" } },
  { id: "terminal", name: "Terminal", blurb: "Hacker console: phosphor green outlines, square corners, scanlines.", font: "mono", scanlines: true, vars: { "--bg": "#000000", "--bg-2": "#0a1d0a", "--bg-3": "#133613", "--border": "#2a8a2a", "--fg": "#d2ffd2", "--fg-2": "#8df08d", "--fg-3": "#62c462", "--mint": "#39ff14", "--red": "#ff6b6b", "--amber": "#ffd23f", "--blue": "#5cf2ff", "--violet": "#d59bff", "--bar": "#041004", "--head": "#0d3a0d", "--field": "#000000", "--tint": "57,255,20", "--mint-dim": "rgba(57,255,20,.18)", "--red-dim": "rgba(255,107,107,.18)", "--amber-dim": "rgba(255,210,63,.18)" } },
  { id: "trader", name: "Trader", blurb: "Trading desk: solid amber title bars, square panels, dense data.", vars: { "--bg": "#000000", "--bg-2": "#1a1a1a", "--bg-3": "#2a2a2a", "--border": "#4d4d4d", "--fg": "#fbf8f0", "--fg-2": "#d3cdc0", "--fg-3": "#aaa394", "--mint": "#ffb000", "--red": "#ff6464", "--amber": "#ffe08a", "--blue": "#6cb6ff", "--violet": "#c9a2ff", "--bar": "#141414", "--head": "#ffb000", "--field": "#000000", "--tint": "255,220,150", "--mint-dim": "rgba(255,176,0,.18)", "--red-dim": "rgba(255,100,100,.18)", "--amber-dim": "rgba(255,224,138,.18)" } },
  { id: "midnight", name: "Midnight", blurb: "Deep navy glass with cyan and indigo light.", vars: { "--bg": "#050818", "--bg-2": "#131b45", "--bg-3": "#1f2a66", "--border": "#3f51a8", "--fg": "#f1f4ff", "--fg-2": "#c2ccf7", "--fg-3": "#9dabe6", "--mint": "#2fdcf5", "--red": "#ff7d98", "--amber": "#fdc940", "--blue": "#9aa5ff", "--violet": "#c79bff", "--bar": "#0b1130", "--head": "#1c2760", "--field": "#0a1030", "--tint": "140,160,255", "--mint-dim": "rgba(47,220,245,.18)", "--red-dim": "rgba(255,125,152,.18)", "--amber-dim": "rgba(253,201,64,.18)" } },
  { id: "ember", name: "Ember", blurb: "Warm charcoal with glowing orange edges.", vars: { "--bg": "#0d0705", "--bg-2": "#291a14", "--bg-3": "#3b271e", "--border": "#6b4838", "--fg": "#fff4ee", "--fg-2": "#e2cbbf", "--fg-3": "#bfa294", "--mint": "#ff8a57", "--red": "#ff6f86", "--amber": "#ffcb5c", "--blue": "#74bcff", "--violet": "#d3a0ff", "--bar": "#1a0f0b", "--head": "#3d2318", "--field": "#140b08", "--tint": "255,170,130", "--mint-dim": "rgba(255,138,87,.18)", "--red-dim": "rgba(255,111,134,.18)", "--amber-dim": "rgba(255,203,92,.18)" } },
  { id: "paper", name: "Paper", blurb: "Light mode: white sheets on grey, dark text, green ink.", light: true, vars: { "--bg": "#dfe5ec", "--bg-2": "#ffffff", "--bg-3": "#eaf0f6", "--border": "#a9b7c7", "--fg": "#0b1424", "--fg-2": "#334155", "--fg-3": "#516074", "--mint": "#08704f", "--red": "#b8152c", "--amber": "#855000", "--blue": "#1d4fd8", "--violet": "#6d3bd1", "--bar": "#ffffff", "--head": "#e2eaf2", "--field": "#ffffff", "--tint": "51,65,85", "--mint-dim": "rgba(8,112,79,.14)", "--red-dim": "rgba(184,21,44,.14)", "--amber-dim": "rgba(133,80,0,.14)" } },
  { id: "retro95", name: "Retro 95", blurb: "Windows 95 style: teal desktop, grey bevels, navy title bars, a taskbar.", light: true, vars: { "--bg": "#ffffff", "--bg-2": "#c3c3c3", "--bg-3": "#ffffff", "--border": "#808080", "--fg": "#000000", "--fg-2": "#1c1c1c", "--fg-3": "#383838", "--mint": "#004d2c", "--red": "#8f0000", "--amber": "#5a3c00", "--blue": "#000080", "--violet": "#4b0082", "--bar": "#c3c3c3", "--head": "#000080", "--field": "#ffffff", "--tint": "0,0,0", "--mint-dim": "rgba(0,77,44,.14)", "--red-dim": "rgba(143,0,0,.14)", "--amber-dim": "rgba(90,60,0,.14)" } },
];

export const THEME_KEY = "ashesignal.theme";
export const DEFAULT_THEME = "foundry";

/** Inline boot script: applies the stored theme before first paint (no flash). */
export const THEME_BOOT = `(function(){try{var q=new URLSearchParams(location.search).get("theme");if(q){localStorage.setItem(${JSON.stringify(THEME_KEY)},q);}var t=localStorage.getItem(${JSON.stringify(THEME_KEY)})||${JSON.stringify(DEFAULT_THEME)};document.documentElement.setAttribute("data-theme",t);}catch(e){}})();`;

export function applyTheme(id: string) {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-theme", id);
  try { localStorage.setItem(THEME_KEY, id); } catch {}
  window.dispatchEvent(new Event("theme-change"));
}

export function currentTheme(): string {
  if (typeof document === "undefined") return DEFAULT_THEME;
  return document.documentElement.getAttribute("data-theme") ?? DEFAULT_THEME;
}

/** Read the live palette (for canvases that cannot use CSS variables). */
export function palette() {
  const cs = typeof window !== "undefined" ? getComputedStyle(document.documentElement) : null;
  const g = (v: string, fb: string) => (cs ? cs.getPropertyValue(v).trim() || fb : fb);
  return { bg: g("--bg", "#0b0f14"), bg3: g("--bg-3", "#161e27"), border: g("--border", "#1f2a35"), fg: g("--fg", "#e6edf3"), fg2: g("--fg-2", "#9fb0c0"), fg3: g("--fg-3", "#6b7a89"), mint: g("--mint", "#36bd94"), red: g("--red", "#f0506e"), amber: g("--amber", "#f2b544"), blue: g("--blue", "#5aa7ff") };
}

export function themeCss(): string {
  return THEMES.filter((t) => Object.keys(t.vars).length).map((t) => `:root[data-theme="${t.id}"]{${Object.entries(t.vars).map(([k, v]) => `${k}:${v}`).join(";")};color-scheme:${t.light ? "light" : "dark"};${t.font === "mono" ? "--font-sans:var(--font-geist-mono),ui-monospace,monospace;" : ""}}`).join("\n");
}

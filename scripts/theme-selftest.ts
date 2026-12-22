// Stage 62: every theme must keep its layers apart and its text readable. Run: npx tsx scripts/theme-selftest.ts
import { THEMES, themeCss } from "../src/lib/themes";
let fails = 0, n = 0;
const check = (name: string, ok: boolean, info: string) => { n++; if (!ok) { fails++; console.log(`FAIL ${name}: ${info}`); } };
const lum = (h: string) => { const v = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
const c = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
for (const t of THEMES) {
  const v = t.vars, page = t.id === "retro95" ? "#006e6e" : v["--bg"];
  const row = { card: c(v["--bg-2"], page), inner: c(v["--bg-3"], v["--bg-2"]), border: c(v["--border"], v["--bg-2"]), faint: Math.min(c(v["--fg-3"], v["--bg-2"]), c(v["--fg-3"], v["--bg-3"])) };
  console.log(t.id.padEnd(10), Object.entries(row).map(([k, x]) => `${k} ${x.toFixed(2)}`).join("  "));
  check(`${t.id} card vs page`, row.card >= 1.15, row.card.toFixed(2));
  check(`${t.id} inner box vs card`, row.inner >= 1.12, row.inner.toFixed(2));
  check(`${t.id} border vs card`, row.border >= 1.7, row.border.toFixed(2));
  for (const f of ["--fg", "--fg-2", "--fg-3", "--mint", "--red", "--amber", "--blue"]) for (const b of ["--bg-2", "--bg-3"]) check(`${t.id} ${f} on ${b}`, c(v[f], v[b]) >= 4.5, c(v[f], v[b]).toFixed(2));
}
check("white text on the retro desktop", c("#ffffff", "#006e6e") >= 4.5, "");
check("css covers every theme", THEMES.every((t) => themeCss().includes(`data-theme="${t.id}"`)), "");
console.log(`${n - fails} passed, ${fails} failed`); process.exit(fails ? 1 : 0);

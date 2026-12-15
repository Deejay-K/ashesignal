// Stage 60.1: auto-refresh that pauses while the tab is hidden (a background tab used to keep asking the server, and
// through it Supabase, every few seconds for hours). When the tab is shown again after a pause, it refreshes once.
export function everyVisible(fn: () => void, ms: number): () => void {
  let last = Date.now();
  const hidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";
  const run = () => { last = Date.now(); fn(); };
  const t = setInterval(() => { if (!hidden()) run(); }, ms);
  const onShow = () => { if (!hidden() && Date.now() - last >= ms) run(); };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onShow);
  return () => { clearInterval(t); if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onShow); };
}

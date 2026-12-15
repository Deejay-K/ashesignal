// Stage 60.1: lets Vercel's CDN answer repeat requests for public data, so a busy page (or many visitors) does not ask
// the server, and through it Supabase, for the same answer again and again.
// - Only successful GET answers are cached; "live=1" (Refresh live) and anything with a secret never are.
// - Routes whose answer depends on the visitor's exchange cookie (venue) are shared only when the URL names the venue;
//   otherwise only the visitor's own browser keeps them briefly.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Handler = (req: any, ctx?: any) => Promise<Response> | Response;

export function cacheHeader(url: URL, seconds: number, venueDependent: boolean): string | null {
  if (url.searchParams.get("live") === "1" || url.searchParams.has("secret") || url.searchParams.get("force") === "1") return null;
  const shared = !venueDependent || url.searchParams.has("venue");
  return shared ? `public, max-age=0, s-maxage=${seconds}, stale-while-revalidate=${seconds * 4}` : `private, max-age=${Math.min(seconds, 60)}`;
}

export function cdnCached<T extends Handler>(handler: T, seconds: number, o: { venue?: boolean } = {}): T {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (async (req: any, ctx?: any) => {
    const res = await handler(req, ctx);
    if (res.status !== 200) return res;
    let url: URL;
    try { url = new URL(req?.url ?? "http://local/"); } catch { url = new URL("http://local/"); }
    const h = cacheHeader(url, seconds, !!o.venue);
    if (h) { try { res.headers.set("Cache-Control", h); } catch { /* immutable headers: leave as is */ } }
    return res;
  }) as T;
}

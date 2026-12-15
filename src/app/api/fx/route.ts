import { NextResponse } from "next/server";
import { fetchJson, safe } from "@/lib/fetch";
import { cdnCached } from "@/lib/http-cache";

export const dynamic = "force-dynamic";
export const CURRENCIES = ["USD", "CAD", "EUR", "GBP", "AUD", "JPY", "CHF", "BRL", "INR", "MXN"];

/** USD -> other currency rates (frankfurter.app, ECB data, free). Cached 1h. */
async function handleGET() {
  const r = await safe(fetchJson<{ rates: Record<string, number> }>(`https://api.frankfurter.app/latest?from=USD&to=${CURRENCIES.filter((c) => c !== "USD").join(",")}`, { provider: "frankfurter", ttl: 3_600_000 }));
  if (!r.ok) return NextResponse.json({ rates: { USD: 1 }, error: r.error }, { status: 200 });
  return NextResponse.json({ rates: { USD: 1, ...r.data.rates }, at: Date.now() });
}

// Stage 60.1: served from Vercel's CDN for 3600 s (see src/lib/http-cache.ts).
export const GET = cdnCached(handleGET, 3600);

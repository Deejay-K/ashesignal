import { NextResponse } from "next/server";
import { getGlobal } from "@/lib/providers/coingecko";
import { getFearGreed } from "@/lib/providers/feargreed";
import { safe } from "@/lib/fetch";
import { cdnCached } from "@/lib/http-cache";

export const dynamic = "force-dynamic";

async function handleGET() {
  const [g, f] = await Promise.all([safe(getGlobal()), safe(getFearGreed(2))]);
  return NextResponse.json({
    overview: g.ok ? g.data : null,
    overviewError: g.ok ? null : g.error,
    fng: f.ok ? f.data[f.data.length - 1] : null,
    fngPrev: f.ok ? f.data[f.data.length - 2] ?? null : null,
    fngError: f.ok ? null : f.error,
  });
}

// Stage 60.1: served from Vercel's CDN for 60 s (see src/lib/http-cache.ts).
export const GET = cdnCached(handleGET, 60);

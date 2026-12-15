import { NextRequest, NextResponse } from "next/server";
import { getMarkets, getMarketsByIds } from "@/lib/providers/coingecko";
import { safe } from "@/lib/fetch";
import { cdnCached } from "@/lib/http-cache";

export const dynamic = "force-dynamic";

async function handleGET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const ids = sp.get("ids");
  const page = Number(sp.get("page") ?? 1);
  const perPage = Math.min(250, Number(sp.get("perPage") ?? 100));
  const r = await safe(ids ? getMarketsByIds(ids.split(",").filter(Boolean)) : getMarkets(page, perPage, true));
  if (!r.ok) return NextResponse.json({ error: r.error, coins: [] }, { status: 502 });
  return NextResponse.json({ coins: r.data, source: "coingecko", fetchedAt: Date.now() });
}

// Stage 60.1: served from Vercel's CDN for 60 s (see src/lib/http-cache.ts).
export const GET = cdnCached(handleGET, 60);

import { NextRequest, NextResponse } from "next/server";
import { priceBoard } from "@/lib/market/prices";
import { venueFromRequest } from "@/lib/venue-pref";
import { cdnCached } from "@/lib/http-cache";

export const dynamic = "force-dynamic";

async function handleGET(req: NextRequest) {
  const symbol = req.nextUrl.searchParams.get("symbol")?.trim();
  if (!symbol) return NextResponse.json({ error: "symbol required" }, { status: 400 });
  return NextResponse.json(await priceBoard(symbol, venueFromRequest(req)));
}

// Stage 60.1: served from Vercel's CDN for 15 s (see src/lib/http-cache.ts).
export const GET = cdnCached(handleGET, 15, { venue: true });

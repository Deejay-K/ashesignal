import { NextRequest, NextResponse } from "next/server";
import { discover } from "@/lib/market/discover";
import { venueFromRequest } from "@/lib/venue-pref";
import { cdnCached } from "@/lib/http-cache";

export const dynamic = "force-dynamic";

async function handleGET(req: NextRequest) {
  try {
    return NextResponse.json(await discover(venueFromRequest(req)));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

// Stage 60.1: served from Vercel's CDN for 120 s (see src/lib/http-cache.ts).
export const GET = cdnCached(handleGET, 120, { venue: true });

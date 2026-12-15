import { NextRequest, NextResponse } from "next/server";
import { buildMarketBriefing } from "@/lib/ai/market";
import { cdnCached } from "@/lib/http-cache";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function handleGET(req: NextRequest) {
  try {
    return NextResponse.json(await buildMarketBriefing(req.nextUrl.searchParams.get("force") === "1"));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}

// Stage 60.1: served from Vercel's CDN for 600 s (see src/lib/http-cache.ts).
export const GET = cdnCached(handleGET, 600);

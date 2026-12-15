import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { venueFromRequest } from "@/lib/venue-pref";
import { buildHeadline } from "@/lib/headline";
import { cdnCached } from "@/lib/http-cache";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** The one sentence at the top of the dashboard: where the market is, and what that means for you today. */
async function handleGET(req: NextRequest) {
  return NextResponse.json(await buildHeadline(supabaseAdmin(), venueFromRequest(req)));
}

// Stage 60.1: served from Vercel's CDN for 120 s (see src/lib/http-cache.ts).
export const GET = cdnCached(handleGET, 120, { venue: true });

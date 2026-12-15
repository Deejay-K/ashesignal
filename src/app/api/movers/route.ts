import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { buildMovers } from "@/lib/movers";
import { venueFromRequest } from "@/lib/venue-pref";
import { cdnCached } from "@/lib/http-cache";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

async function handleGET(req: NextRequest) {
  return NextResponse.json(await buildMovers(supabaseAdmin(), venueFromRequest(req)));
}

// Stage 60.1: served from Vercel's CDN for 120 s (see src/lib/http-cache.ts).
export const GET = cdnCached(handleGET, 120, { venue: true });

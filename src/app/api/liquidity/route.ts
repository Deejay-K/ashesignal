import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { liquidityChanges } from "@/lib/market/liquidity";
import { cdnCached } from "@/lib/http-cache";

export const dynamic = "force-dynamic";

async function handleGET(req: NextRequest) {
  const sb = supabaseAdmin();
  if (!sb) return NextResponse.json({ changes: [], note: "Liquidity tracking needs the worker (SUPABASE_SERVICE_ROLE_KEY)." });
  const hours = Number(req.nextUrl.searchParams.get("hours") ?? 24);
  return NextResponse.json({ changes: await liquidityChanges(sb, hours), hours });
}

// Stage 60.1: served from Vercel's CDN for 300 s (see src/lib/http-cache.ts).
export const GET = cdnCached(handleGET, 300);

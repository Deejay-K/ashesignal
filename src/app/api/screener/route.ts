import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { cdnCached } from "@/lib/http-cache";

export const dynamic = "force-dynamic";

async function handleGET(req: NextRequest) {
  const sb = supabaseAdmin();
  if (!sb) return NextResponse.json({ rows: [], note: "Screener needs the worker (SUPABASE_SERVICE_ROLE_KEY)." });
  const tf = req.nextUrl.searchParams.get("tf") ?? "4h";
  const { data } = await sb.from("coin_metrics").select("*").eq("timeframe", tf).order("opportunity", { ascending: false }).limit(300);
  const newest = (data ?? []).reduce((m, r) => Math.max(m, Date.parse(r.updated_at)), 0);
  return NextResponse.json({ rows: data ?? [], tf, updatedAt: newest || null });
}

// Stage 60.1: served from Vercel's CDN for 60 s (see src/lib/http-cache.ts).
export const GET = cdnCached(handleGET, 60);

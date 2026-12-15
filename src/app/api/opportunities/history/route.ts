import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { cdnCached } from "@/lib/http-cache";

export const dynamic = "force-dynamic";

/** Category change history: ?asset=cg:bitcoin for one asset, otherwise the latest changes across all. */
async function handleGET(req: NextRequest) {
  const sb = supabaseAdmin();
  if (!sb) return NextResponse.json({ rows: [] });
  const asset = req.nextUrl.searchParams.get("asset");
  let q = sb.from("category_history").select("*").order("changed_at", { ascending: false }).limit(asset ? 60 : 80);
  if (asset) q = q.eq("asset_key", asset);
  const { data } = await q;
  return NextResponse.json({ rows: data ?? [] });
}

// Stage 60.1: served from Vercel's CDN for 120 s (see src/lib/http-cache.ts).
export const GET = cdnCached(handleGET, 120);

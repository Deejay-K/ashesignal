import { NextResponse } from "next/server";
import { marketRegime } from "@/lib/market/regime";
import { cdnCached } from "@/lib/http-cache";

export const dynamic = "force-dynamic";
async function handleGET() {
  try { const r = await marketRegime(); return NextResponse.json(r ?? { error: "unavailable" }, { status: r ? 200 : 503 }); } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 500 }); }
}

// Stage 60.1: served from Vercel's CDN for 300 s (see src/lib/http-cache.ts).
export const GET = cdnCached(handleGET, 300);

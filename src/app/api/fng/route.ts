import { NextRequest, NextResponse } from "next/server";
import { getFearGreed } from "@/lib/providers/feargreed";
import { safe } from "@/lib/fetch";
import { cdnCached } from "@/lib/http-cache";

export const dynamic = "force-dynamic";

async function handleGET(req: NextRequest) {
  const limit = Math.min(2000, Number(req.nextUrl.searchParams.get("limit") ?? 365));
  const r = await safe(getFearGreed(limit));
  if (!r.ok) return NextResponse.json({ error: r.error, data: [] }, { status: 502 });
  return NextResponse.json({ data: r.data, source: "alternative.me" });
}

// Stage 60.1: served from Vercel's CDN for 600 s (see src/lib/http-cache.ts).
export const GET = cdnCached(handleGET, 600);

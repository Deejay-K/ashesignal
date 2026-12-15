// Next.js 16 proxy (formerly middleware): refreshes the Supabase session cookie on page loads of signed-in visitors.
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { SUPABASE_ANON, SUPABASE_ENABLED, SUPABASE_URL } from "@/lib/supabase/env";

export async function proxy(req: NextRequest) {
  let res = NextResponse.next({ request: req });
  if (!SUPABASE_ENABLED) return res;
  // Stage 60.1: only real page loads refresh the session. API routes check the user themselves, prefetches and
  // visitors who are not signed in need nothing. This used to cost one Supabase Auth request per request.
  if (req.nextUrl.pathname.startsWith("/api/")) return res;
  if (req.headers.get("next-router-prefetch") || req.headers.get("purpose") === "prefetch") return res;
  if (!req.cookies.getAll().some((c) => c.name.startsWith("sb-") && c.name.includes("auth-token"))) return res;
  const sb = createServerClient(SUPABASE_URL, SUPABASE_ANON, {
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll: (all) => {
        all.forEach(({ name, value }) => req.cookies.set(name, value));
        res = NextResponse.next({ request: req });
        all.forEach(({ name, value, options }) => res.cookies.set(name, value, options));
      },
    },
  });
  await sb.auth.getUser();
  return res;
}

export const config = { matcher: ["/((?!api/|_next/static|_next/image|favicon.ico|favicon.svg|brand/|icon-|.*\\.(?:png|jpg|jpeg|svg|webp|ico|txt|xml|json)$).*)"] };

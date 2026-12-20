import { NextRequest, NextResponse } from "next/server";

/**
 * GET → Express /events (home page). Logged-out visitors all get the same answer, so that one is
 * cached at Netlify's edge for a short while (the slow part is the trip to the US, not Express).
 * Logged-in answers carry per-user flags (isBooked, isAllowed) and are never cached; the edge cache
 * is keyed on the session cookie so a cached logged-out answer is never served to a logged-in user.
 */
export async function GET(req: NextRequest) {
  const token = req.cookies.get("hmo_jwt")?.value;
  const apiUrl = process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
  const headers: Record<string, string> = {};
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const res = await fetch(`${apiUrl}/events`, { headers, cache: "no-store" });

  const data = await res.json().catch(() => ({ error: "Unexpected response from API" }));
  const cacheHeaders: Record<string, string> =
    res.ok && !token
      ? {
          "Cache-Control": "public, max-age=0, must-revalidate",
          "Netlify-CDN-Cache-Control": "public, s-maxage=30, stale-while-revalidate=300",
          "Netlify-Vary": "cookie=hmo_jwt",
        }
      : { "Cache-Control": "private, no-store", "Netlify-Vary": "cookie=hmo_jwt" };
  return NextResponse.json(data, { status: res.status, headers: cacheHeaders });
}

import { NextResponse } from "next/server";

/** Same-origin URL for YouTube's own thumbnail (see ./thumb/[videoId]); custom thumbnails pass through. */
function localThumb(url: string | null | undefined, videoId: string | undefined) {
  const m = url?.match(/^https:\/\/i\.ytimg\.com\/vi\/([A-Za-z0-9_-]{11})\/hqdefault\.jpg$/);
  if (m) return `/api/sets/thumb/${m[1]}`;
  if (!url && videoId) return `/api/sets/thumb/${videoId}`;
  return url ?? null;
}

/**
 * GET → Express /sets (the home page's Past events list). Public and the same for everyone,
 * so it is cached at Netlify's edge: admin changes show up within a few minutes.
 */
export async function GET() {
  const apiUrl = process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
  try {
    const res = await fetch(`${apiUrl}/sets`, { cache: "no-store" });
    const data = await res.json().catch(() => ({ sets: [] }));
    if (!res.ok) return NextResponse.json(data, { status: res.status });
    const sets = (Array.isArray(data?.sets) ? data.sets : []).map(
      (s: { thumbnailUrl?: string | null; videoId?: string }) => ({ ...s, thumbnailUrl: localThumb(s.thumbnailUrl, s.videoId) })
    );
    return NextResponse.json(
      { sets },
      {
        headers: {
          "Cache-Control": "public, max-age=0, must-revalidate",
          "Netlify-CDN-Cache-Control": "public, s-maxage=120, stale-while-revalidate=86400, durable",
        },
      }
    );
  } catch {
    return NextResponse.json({ sets: [] }, { status: 502 });
  }
}

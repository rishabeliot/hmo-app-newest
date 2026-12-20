/**
 * GET /api/sets/thumb/<videoId> — a past set's YouTube thumbnail, served from our own domain.
 * Phones with content blockers / Safari privacy settings often refuse i.ytimg.com, which left
 * the Past events list with empty boxes; same-origin images aren't blocked. Cached at the edge.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ videoId: string }> }) {
  const { videoId } = await params;
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return new Response("Not found", { status: 404 });
  try {
    const res = await fetch(`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`);
    if (!res.ok) return new Response("Not found", { status: 404 });
    return new Response(res.body, {
      headers: {
        "Content-Type": res.headers.get("content-type") ?? "image/jpeg",
        "Cache-Control": "public, max-age=86400",
        "Netlify-CDN-Cache-Control": "public, s-maxage=604800, stale-while-revalidate=604800, durable",
      },
    });
  } catch {
    return new Response("Unavailable", { status: 502 });
  }
}

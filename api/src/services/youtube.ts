/**
 * YouTube helpers for Past sets. Details come from YouTube's public oEmbed endpoint
 * (no API key): the video's title and thumbnail. oEmbed has no duration or venue.
 */

/** The 11-character video id from any common YouTube link, or null. */
export function youtubeVideoId(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^www\.|^m\./, '');
  let id: string | null = null;
  if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
  else if (host === 'youtube.com' || host === 'music.youtube.com') {
    id = u.searchParams.get('v');
    const m = u.pathname.match(/^\/(?:embed|shorts|live)\/([^/?#]+)/);
    if (!id && m) id = m[1];
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

export const youtubeThumbnail = (videoId: string) => `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

/**
 * Splits "VAULT88 | Concept01" into title + subtitle (venue line). Titles without a clear
 * separator stay whole and the subtitle is left for the admin to fill in.
 */
export function splitTitle(full: string): { title: string; subtitle: string | null } {
  const t = full.trim();
  for (const sep of [' | ', ' — ', ' – ', ' · ', ' @ ', ' - ']) {
    const i = t.indexOf(sep);
    if (i > 0) {
      const title = t.slice(0, i).trim();
      const subtitle = t.slice(i + sep.length).trim();
      if (title && subtitle) return { title: title.slice(0, 200), subtitle: subtitle.slice(0, 200) };
    }
  }
  return { title: t.slice(0, 200), subtitle: null };
}

export type YoutubeLookup = { videoId: string; url: string; title: string; subtitle: string | null; thumbnailUrl: string; channel: string | null };

/** Looks a video up via oEmbed. Throws a readable Error for bad / private / missing videos. */
export async function lookupYoutube(url: string): Promise<YoutubeLookup> {
  const videoId = youtubeVideoId(url);
  if (!videoId) throw new Error("That doesn't look like a YouTube video link");
  const canonical = `https://www.youtube.com/watch?v=${videoId}`;
  // Fixed host; only the video URL is passed as a parameter.
  const res = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(canonical)}`, {
    signal: AbortSignal.timeout(8000),
  });
  if (res.status === 401 || res.status === 403) throw new Error('This video is private or can’t be embedded');
  if (!res.ok) throw new Error('Couldn’t find that video on YouTube');
  const data = (await res.json()) as { title?: string; author_name?: string };
  const { title, subtitle } = splitTitle(data.title ?? '');
  return { videoId, url: canonical, title, subtitle, thumbnailUrl: youtubeThumbnail(videoId), channel: data.author_name ?? null };
}

/**
 * Minimal YouTube Data API v3 client for searching music, used by the Android app.
 * Environment-agnostic like SubsonicClient: `fetch` is injected.
 *
 * Only metadata comes from here. Playback is YouTube's own embedded player (IFrame API):
 * extracting audio streams would break YouTube's terms, so this project never does it.
 *
 * Quota: search.list costs 100 units, videos.list 1 unit; the free daily quota is 10,000 units,
 * so roughly 100 searches a day. Callers should cache results.
 */
export interface YouTubeClientConfig {
  apiKey: string;
  /** Extra headers on every request, e.g. X-Android-Package / X-Android-Cert for Android-restricted keys. */
  headers?: Record<string, string>;
  baseUrl?: string;
  timeoutMs?: number;
  /** ISO 3166 region for search results. */
  regionCode?: string;
}

export interface YouTubeVideo {
  videoId: string;
  title: string;
  /** Channel name with YouTube's auto-generated " - Topic" suffix removed. */
  artist: string;
  channelTitle: string;
  durationSec: number | null;
  thumbnailUrl: string | null;
  publishedAt: string | null;
}

export interface YouTubeSearchPage { items: YouTubeVideo[]; nextPageToken: string | null }

export class YouTubeError extends Error {
  constructor(message: string, readonly status: number, readonly reason?: string) { super(message); }
}

/** "PT1H2M3S" → 3723. Returns null for anything that isn't an ISO 8601 duration (e.g. live "P0D"). */
export function parseIsoDuration(iso: string | null | undefined): number | null {
  const m = iso?.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/);
  if (!m) return null;
  const [, d, h, min, s] = m;
  const total = Number(d ?? 0) * 86400 + Number(h ?? 0) * 3600 + Number(min ?? 0) * 60 + Number(s ?? 0);
  return total > 0 ? total : null;
}

/** search.list returns HTML-escaped titles ("Rock &amp; Roll", "Don&#39;t"). */
export function decodeHtmlEntities(s: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    }
    return named[e.toLowerCase()] ?? all;
  });
}

/** Map API error reasons to something a person can act on. */
function friendlyError(status: number, reason: string | undefined, apiMessage: string | undefined): string {
  switch (reason) {
    case 'quotaExceeded': case 'dailyLimitExceeded':
      return 'YouTube search quota used up for today (about 100 searches a day). It resets at midnight Pacific time.';
    case 'keyInvalid': case 'badRequest':
      if (reason === 'keyInvalid' || /api key/i.test(apiMessage ?? '')) return 'YouTube rejected the API key. Check that it was copied completely.';
      break;
    case 'accessNotConfigured': case 'SERVICE_DISABLED':
      return 'The YouTube Data API v3 is not enabled for this key\'s Google Cloud project. Enable it in the Google Cloud console.';
    case 'ipRefererBlocked': case 'forbidden': case 'API_KEY_ANDROID_APP_BLOCKED': case 'API_KEY_SERVICE_BLOCKED':
      return 'This API key is restricted and does not allow this app. Check the key\'s application and API restrictions.';
  }
  if (status === 400 && /api key/i.test(apiMessage ?? '')) return 'YouTube rejected the API key. Check that it was copied completely.';
  return `YouTube API error ${status}${apiMessage ? `: ${apiMessage}` : ''}`;
}

interface ApiErrorBody { error?: { code?: number; message?: string; errors?: { reason?: string }[]; details?: { reason?: string }[]; status?: string } }

export class YouTubeClient {
  private fetchImpl: typeof fetch;
  private base: string;

  constructor(private cfg: YouTubeClientConfig, fetchImpl?: typeof fetch) {
    if (!cfg.apiKey.trim()) throw new YouTubeError('YouTube API key is required', 400);
    this.fetchImpl = fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.base = (cfg.baseUrl ?? 'https://www.googleapis.com/youtube/v3').replace(/\/+$/, '');
  }

  private async get<T>(path: string, params: Record<string, string | number | undefined>): Promise<T> {
    const u = new URL(`${this.base}/${path}`);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') u.searchParams.set(k, String(v));
    u.searchParams.set('key', this.cfg.apiKey.trim());
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.cfg.timeoutMs ?? 15_000);
    let res: Response;
    try {
      res = await this.fetchImpl(u.toString(), { headers: { Accept: 'application/json', ...this.cfg.headers }, signal: ctl.signal });
    } catch (e) {
      throw new YouTubeError(ctl.signal.aborted ? 'YouTube did not respond in time' : `Could not reach YouTube: ${(e as Error).message}`, 502);
    } finally { clearTimeout(timer); }
    const text = await res.text();
    let body: unknown;
    try { body = text ? JSON.parse(text) : {}; } catch { body = {}; }
    if (!res.ok) {
      const err = (body as ApiErrorBody).error;
      const reason = err?.errors?.[0]?.reason ?? err?.details?.find((d) => d.reason)?.reason ?? err?.status;
      throw new YouTubeError(friendlyError(res.status, reason, err?.message), res.status, reason);
    }
    return body as T;
  }

  /** Search music videos that can be embedded, with durations (search.list + one videos.list). */
  async search(query: string, pageToken?: string | null, maxResults = 20): Promise<YouTubeSearchPage> {
    const q = query.trim();
    if (!q) return { items: [], nextPageToken: null };
    type SearchRes = { nextPageToken?: string; items?: { id?: { videoId?: string }; snippet?: Snippet }[] };
    type Snippet = { title?: string; channelTitle?: string; publishedAt?: string; liveBroadcastContent?: string; thumbnails?: Record<string, { url?: string }> };
    const s = await this.get<SearchRes>('search', {
      part: 'snippet', type: 'video', videoCategoryId: 10, videoEmbeddable: 'true', safeSearch: 'none',
      q, maxResults: Math.min(Math.max(maxResults, 1), 50), pageToken: pageToken ?? undefined, regionCode: this.cfg.regionCode,
    });
    const hits = (s.items ?? []).filter((i) => i.id?.videoId && i.snippet?.liveBroadcastContent !== 'live' && i.snippet?.liveBroadcastContent !== 'upcoming');
    const durations = new Map<string, number | null>();
    if (hits.length) {
      type VideosRes = { items?: { id: string; contentDetails?: { duration?: string } }[] };
      const v = await this.get<VideosRes>('videos', { part: 'contentDetails', id: hits.map((h) => h.id!.videoId!).join(','), maxResults: 50 });
      for (const it of v.items ?? []) durations.set(it.id, parseIsoDuration(it.contentDetails?.duration));
    }
    const items = hits.map((h): YouTubeVideo => {
      const sn = h.snippet!;
      const channelTitle = decodeHtmlEntities(sn.channelTitle ?? '');
      const th = sn.thumbnails ?? {};
      return {
        videoId: h.id!.videoId!,
        title: decodeHtmlEntities(sn.title ?? 'Untitled'),
        artist: channelTitle.replace(/\s+-\s+Topic$/, '') || 'YouTube',
        channelTitle,
        durationSec: durations.get(h.id!.videoId!) ?? null,
        thumbnailUrl: th.medium?.url ?? th.high?.url ?? th.default?.url ?? null,
        publishedAt: sn.publishedAt ?? null,
      };
    });
    return { items, nextPageToken: s.nextPageToken ?? null };
  }

  /** Cheapest call that proves the key works (videos.list, 1 quota unit). */
  async test(): Promise<void> {
    await this.get('videos', { part: 'id', id: 'dQw4w9WgXcQ' });
  }
}

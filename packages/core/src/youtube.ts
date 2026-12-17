import type { Track } from './track';
import { duplicateKey } from './duplicates';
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
  /** The user's API key (search). Either this or `token`. */
  apiKey?: string;
  /** A Google sign-in access token, fetched fresh per request (the user's own playlists and likes). */
  token?: () => Promise<string>;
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

/** One of the signed-in user's own playlists; `etag` changes when the playlist does. */
export interface YouTubeMyPlaylist { id: string; title: string; count: number; etag: string }

export interface YouTubeSearchPage { items: YouTubeVideo[]; nextPageToken: string | null }

/** A YouTube Music album, which the Data API exposes as a playlist. */
export interface YouTubeAlbum {
  playlistId: string;
  /** Album name with YouTube Music's "Album - " prefix removed. */
  title: string;
  artist: string;
  channelTitle: string;
  thumbnailUrl: string | null;
}

export interface YouTubeAlbumPage { items: YouTubeAlbum[]; nextPageToken: string | null }

const stripTopic = (channel: string) => channel.replace(/\s+-\s+Topic$/, '').replace(/VEVO$/, '').trim();

/** Thumbnail for a video id (no API call needed). */
export const youtubeThumbnail = (videoId: string) => `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/mqdefault.jpg`;

/**
 * Song title and artist from a video. Auto-generated "Artist - Topic" channels already use the
 * song title; other music videos are usually titled "Artist - Song (Official Video)".
 */
export function songFromVideo(title: string, channelTitle: string): { title: string; artist: string } {
  const channelArtist = stripTopic(channelTitle) || 'YouTube';
  if (/\s+-\s+Topic$/.test(channelTitle)) return { title: title.trim(), artist: channelArtist };
  let t = title.replace(/\s*[([]\s*(official\s*)?(music\s*)?(video|audio|lyrics?|lyric video|visuali[sz]er|hd|hq|4k|remastered)[^)\]]*[)\]]/gi, '').trim();
  let artist = channelArtist;
  const m = t.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (m) { artist = m[1].trim(); t = m[2].trim(); }
  return { title: t || title.trim(), artist };
}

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
    case 'authError': case 'UNAUTHENTICATED': case 'insufficientPermissions': case 'ACCESS_TOKEN_SCOPE_INSUFFICIENT':
      return 'Google sign-in has expired or was turned off. Sign in with Google again in Settings.';
    case 'youtubeSignupRequired': case 'channelNotFound':
      return 'This Google account has no YouTube channel yet. Open YouTube once with this account, then try again.';
    case 'ipRefererBlocked': case 'forbidden': case 'API_KEY_ANDROID_APP_BLOCKED': case 'API_KEY_SERVICE_BLOCKED':
      return 'This API key is restricted and does not allow this app. Check the key\'s application and API restrictions.';
  }
  if (status === 400 && /api key/i.test(apiMessage ?? '')) return 'YouTube rejected the API key. Check that it was copied completely.';
  return `YouTube API error ${status}${apiMessage ? `: ${apiMessage}` : ''}`;
}

interface ApiErrorBody { error?: { code?: number; message?: string; errors?: { reason?: string }[]; details?: { reason?: string }[]; status?: string } }

/**
 * Most songs read from one YouTube album/playlist (opening it, or importing it from the user's account). Every 50 songs
 * cost 2 quota units (playlistItems + videos), so 5,000 is 200 of the 10,000 a day; a safety cap, not a usual size.
 */
export const YOUTUBE_PLAYLIST_MAX = 5000;

export class YouTubeClient {
  private fetchImpl: typeof fetch;
  private base: string;

  constructor(private cfg: YouTubeClientConfig, fetchImpl?: typeof fetch) {
    if (!cfg.token && !cfg.apiKey?.trim()) throw new YouTubeError('YouTube API key is required', 400);
    this.fetchImpl = fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.base = (cfg.baseUrl ?? 'https://www.googleapis.com/youtube/v3').replace(/\/+$/, '');
  }

  private async get<T>(path: string, params: Record<string, string | number | undefined>): Promise<T> {
    const u = new URL(`${this.base}/${path}`);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') u.searchParams.set(k, String(v));
    const auth: Record<string, string> = {};
    if (this.cfg.token) auth.Authorization = `Bearer ${await this.cfg.token()}`;
    else u.searchParams.set('key', this.cfg.apiKey!.trim());
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), this.cfg.timeoutMs ?? 15_000);
    let res: Response;
    try {
      res = await this.fetchImpl(u.toString(), { headers: { Accept: 'application/json', ...this.cfg.headers, ...auth }, signal: ctl.signal });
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
        artist: stripTopic(channelTitle) || 'YouTube',
        channelTitle,
        durationSec: durations.get(h.id!.videoId!) ?? null,
        thumbnailUrl: th.medium?.url ?? th.high?.url ?? th.default?.url ?? null,
        publishedAt: sn.publishedAt ?? null,
      };
    });
    return { items, nextPageToken: s.nextPageToken ?? null };
  }

  /** Search YouTube Music albums (search.list type=playlist: 100 quota units). */
  async searchAlbums(query: string, pageToken?: string | null, maxResults = 20): Promise<YouTubeAlbumPage> {
    const q = query.trim();
    if (!q) return { items: [], nextPageToken: null };
    type Res = { nextPageToken?: string; items?: { id?: { playlistId?: string }; snippet?: { title?: string; channelTitle?: string; thumbnails?: Record<string, { url?: string }> } }[] };
    const s = await this.get<Res>('search', {
      part: 'snippet', type: 'playlist', safeSearch: 'none', q: `${q} album`,
      maxResults: Math.min(Math.max(maxResults, 1), 50), pageToken: pageToken ?? undefined, regionCode: this.cfg.regionCode,
    });
    const items = (s.items ?? []).filter((i) => i.id?.playlistId).map((i): YouTubeAlbum => {
      const sn = i.snippet ?? {};
      const channelTitle = decodeHtmlEntities(sn.channelTitle ?? '');
      const th = sn.thumbnails ?? {};
      return {
        playlistId: i.id!.playlistId!,
        title: decodeHtmlEntities(sn.title ?? 'Untitled').replace(/^Album\s*[-–—:]\s*/i, '').trim(),
        artist: stripTopic(channelTitle),
        channelTitle,
        thumbnailUrl: th.high?.url ?? th.medium?.url ?? th.default?.url ?? null,
      };
    });
    return { items, nextPageToken: s.nextPageToken ?? null };
  }

  /**
   * The songs of an album/playlist in order (playlistItems.list, 1 unit per 50 songs, up to `max`),
   * with durations (videos.list, 1 unit per 50). Deleted, private and non-embeddable videos are left out.
   */
  async albumSongs(playlistId: string, max = YOUTUBE_PLAYLIST_MAX): Promise<YouTubeVideo[]> {
    type Item = { snippet?: { title?: string; videoOwnerChannelTitle?: string; publishedAt?: string; resourceId?: { videoId?: string }; thumbnails?: Record<string, { url?: string }> } };
    const raw: Item[] = [];
    let token: string | undefined;
    do {
      const r = await this.get<{ nextPageToken?: string; items?: Item[] }>('playlistItems', { part: 'snippet', playlistId, maxResults: 50, pageToken: token });
      raw.push(...(r.items ?? []));
      token = r.nextPageToken;
    } while (token && raw.length < max);
    const items = raw.filter((i) => i.snippet?.resourceId?.videoId && i.snippet.videoOwnerChannelTitle !== undefined).slice(0, max);
    const details = new Map<string, { durationSec: number | null; embeddable: boolean }>();
    for (let i = 0; i < items.length; i += 50) {
      const ids = items.slice(i, i + 50).map((x) => x.snippet!.resourceId!.videoId!).join(',');
      type V = { items?: { id: string; contentDetails?: { duration?: string }; status?: { embeddable?: boolean } }[] };
      const v = await this.get<V>('videos', { part: 'contentDetails,status', id: ids, maxResults: 50 });
      for (const it of v.items ?? []) details.set(it.id, { durationSec: parseIsoDuration(it.contentDetails?.duration), embeddable: it.status?.embeddable !== false });
    }
    return items.flatMap((i): YouTubeVideo[] => {
      const sn = i.snippet!;
      const id = sn.resourceId!.videoId!;
      const d = details.get(id);
      if (!d?.embeddable) return [];
      const channelTitle = decodeHtmlEntities(sn.videoOwnerChannelTitle ?? '');
      const th = sn.thumbnails ?? {};
      return [{
        videoId: id, title: decodeHtmlEntities(sn.title ?? 'Untitled'), artist: stripTopic(channelTitle) || 'YouTube', channelTitle,
        durationSec: d.durationSec, thumbnailUrl: th.medium?.url ?? th.high?.url ?? th.default?.url ?? null, publishedAt: sn.publishedAt ?? null,
      }];
    });
  }

  /** The signed-in user's channel name (sign-in only), or null if they have no channel. */
  async myChannel(): Promise<string | null> {
    const r = await this.get<{ items?: { snippet?: { title?: string } }[] }>('channels', { part: 'snippet', mine: 'true' });
    return r.items?.[0]?.snippet?.title ? decodeHtmlEntities(r.items[0].snippet.title) : null;
  }

  /** The signed-in user's playlists (1 unit per 50), newest YouTube order. */
  async myPlaylists(max = 200): Promise<YouTubeMyPlaylist[]> {
    type P = { id?: string; etag?: string; snippet?: { title?: string }; contentDetails?: { itemCount?: number } };
    const out: YouTubeMyPlaylist[] = [];
    let token: string | undefined;
    do {
      const r = await this.get<{ nextPageToken?: string; items?: P[] }>('playlists', { part: 'snippet,contentDetails', mine: 'true', maxResults: 50, pageToken: token });
      for (const p of r.items ?? []) if (p.id) out.push({ id: p.id, title: decodeHtmlEntities(p.snippet?.title ?? 'Playlist'), count: p.contentDetails?.itemCount ?? 0, etag: p.etag ?? '' });
      token = r.nextPageToken;
    } while (token && out.length < max);
    return out.slice(0, max);
  }

  /**
   * Music videos the signed-in user liked (videos.list myRating=like, 1 unit per 50), newest first. Only the
   * Music category, embeddable videos (the only ones the app can play): likes of other videos are left out.
   */
  async likedMusic(max = 1000, onProgress?: (n: number) => void): Promise<YouTubeVideo[]> {
    type V = { id: string; snippet?: { title?: string; channelTitle?: string; categoryId?: string; publishedAt?: string; thumbnails?: Record<string, { url?: string }> }; contentDetails?: { duration?: string }; status?: { embeddable?: boolean } };
    const out: YouTubeVideo[] = [];
    let token: string | undefined;
    let seen = 0;
    do {
      const r = await this.get<{ nextPageToken?: string; items?: V[] }>('videos', { part: 'snippet,contentDetails,status', myRating: 'like', maxResults: 50, pageToken: token });
      for (const v of r.items ?? []) {
        seen++;
        if (v.snippet?.categoryId !== '10' || v.status?.embeddable === false) continue;
        const channelTitle = decodeHtmlEntities(v.snippet.channelTitle ?? '');
        const th = v.snippet.thumbnails ?? {};
        out.push({
          videoId: v.id, title: decodeHtmlEntities(v.snippet.title ?? 'Untitled'), artist: stripTopic(channelTitle) || 'YouTube', channelTitle,
          durationSec: parseIsoDuration(v.contentDetails?.duration), thumbnailUrl: th.medium?.url ?? th.high?.url ?? th.default?.url ?? null,
          publishedAt: v.snippet.publishedAt ?? null,
        });
      }
      onProgress?.(out.length);
      token = r.nextPageToken;
    } while (token && seen < max);
    return out;
  }

  /** Cheapest call that proves the key works (videos.list, 1 quota unit). */
  async test(): Promise<void> {
    await this.get('videos', { part: 'id', id: 'dQw4w9WgXcQ' });
  }
}

export const YOUTUBE_PROVIDER = 'youtube';
export const isYouTubeTrack = (t: { providerId: string }) => t.providerId === YOUTUBE_PROVIDER;

/**
 * A YouTube video as a library song (`youtube:<videoId>`). It is played by YouTube's own visible
 * player, never by our audio engine. Songs saved from an album keep the album and track number;
 * a single is its own album.
 */
export function youtubeToTrack(v: YouTubeVideo, album?: { title: string; artist: string; trackNo?: number }): Track {
  const song = songFromVideo(v.title, v.channelTitle || v.artist);
  return {
    id: `${YOUTUBE_PROVIDER}:${v.videoId}`,
    providerId: YOUTUBE_PROVIDER,
    sourceId: v.videoId,
    kind: 'streaming',
    title: song.title,
    artist: song.artist,
    album: album?.title || song.title,
    albumArtist: album?.artist || song.artist,
    trackNo: album?.trackNo ?? null,
    discNo: null,
    year: v.publishedAt ? Number(v.publishedAt.slice(0, 4)) || null : null,
    genre: null,
    durationSec: v.durationSec,
    hasArtwork: true,
    format: 'youtube',
  };
}

/** The search for another copy of a YouTube song its owner won't let play outside YouTube. */
export function replacementQuery(t: Pick<Track, 'title' | 'artist'>): string {
  return `${t.artist} ${t.title}`.trim();
}

/**
 * Another upload of the same song: same title and artist (cleaned like duplicates: "(Official Video)", " - Topic"…),
 * a different video, and a length within 6 s when both are known; the closest length wins, then search order.
 */
export function pickYouTubeReplacement(original: Track, candidates: YouTubeVideo[]): Track | null {
  const key = duplicateKey(original);
  if (!key) return null;
  let best: { t: Track; diff: number } | null = null;
  for (const v of candidates) {
    const t = youtubeToTrack(v);
    if (t.id === original.id || duplicateKey(t) !== key) continue;
    const a = original.durationSec, b = t.durationSec;
    const diff = a != null && b != null ? Math.abs(a - b) : 3;
    if (diff > 6) continue;
    if (!best || diff < best.diff) best = { t, diff };
  }
  return best ? { ...best.t, album: original.album, albumArtist: original.albumArtist, trackNo: original.trackNo, year: original.year ?? best.t.year } : null;
}

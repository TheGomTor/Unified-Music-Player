import type { Track } from './track';

/**
 * SoundCloud through the website's own public API (api-v2) with the client ID its web player uses, found by reading
 * soundcloud.com's scripts. Not an approved API key: it can change or stop working whenever SoundCloud changes its
 * site, so the client finds a new ID by itself and retries once. Used only in Tunebridge 2 (personal edition).
 * Only songs anyone can hear in full are kept: Go+ songs and 30-second previews ("SNIP") are left out.
 */
export const SOUNDCLOUD_PROVIDER = 'soundcloud';
export const SOUNDCLOUD_API = 'https://api-v2.soundcloud.com';
export const SOUNDCLOUD_SITE = 'https://soundcloud.com';
const PAGE = 20;

export interface SoundCloudTranscoding {
  url: string;
  preset?: string;
  snipped?: boolean;
  format?: { protocol?: string; mime_type?: string };
}

export interface SoundCloudRawTrack {
  id: number;
  kind?: string;
  title?: string;
  duration?: number;
  full_duration?: number;
  artwork_url?: string | null;
  genre?: string | null;
  release_date?: string | null;
  created_at?: string | null;
  display_date?: string | null;
  permalink_url?: string;
  policy?: string;
  monetization_model?: string;
  streamable?: boolean;
  user?: { id: number; username?: string; avatar_url?: string | null; permalink_url?: string };
  publisher_metadata?: { artist?: string | null; album_title?: string | null } | null;
  media?: { transcodings?: SoundCloudTranscoding[] };
}

export interface SoundCloudPlaylist {
  id: number;
  title: string;
  artist: string;
  artworkUrl: string | null;
  trackCount: number;
  url: string;
  /** Album, EP or single when SoundCloud marks it as one. */
  isAlbum: boolean;
  year: number | null;
}

export interface SoundCloudUser {
  id: number;
  name: string;
  avatarUrl: string | null;
  followers: number;
  trackCount: number;
  url: string;
}

export interface SoundCloudPage<T> { items: T[]; next: number | null }

/** Bigger cover: SoundCloud's "-large" (100 px) works with any size name. */
export function soundCloudArt(url: string | null | undefined, size = 't500x500'): string | null {
  if (!url) return null;
  return url.replace(/-(large|t\d+x\d+|crop|original)\.(jpg|png)/, `-${size}.$2`);
}

/** The transcoding Tunebridge plays: a full (not snipped) MP3, progressive first, then MP3 over HLS. */
export function pickTranscoding(t: SoundCloudRawTrack): SoundCloudTranscoding | null {
  // Never a preview, and only plain HLS/progressive (not the encrypted streams).
  const list = (t.media?.transcodings ?? []).filter((x) => x.url && !x.snipped);
  // MP3 is "audio/mpeg"; "audio/mpegurl" is an HLS playlist type (SoundCloud's adaptive stream), not MP3.
  const mp3 = (x: SoundCloudTranscoding) => /^audio\/mpeg\s*(;|$)/i.test(x.format?.mime_type ?? '') || /(^|_)mp3(_|$)/i.test(x.preset ?? '');
  const aac = (x: SoundCloudTranscoding) => /^audio\/mp4/i.test(x.format?.mime_type ?? '') && (/mp4a/i.test(x.format?.mime_type ?? '') || /^aac/i.test(x.preset ?? ''));
  const hls = (x: SoundCloudTranscoding) => x.format?.protocol === 'hls';
  // The phone plays these through hls.js: the AAC stream first (160 kbit/s), then MP3 over HLS, then the progressive MP3.
  return list.find((x) => hls(x) && aac(x) && /160/.test(x.preset ?? ''))
    ?? list.find((x) => hls(x) && aac(x))
    ?? list.find((x) => hls(x) && mp3(x))
    ?? list.find((x) => x.format?.protocol === 'progressive' && mp3(x))
    ?? null;
}

/** Whether anyone can hear the whole song in our player: not Go+ only, not a preview, not blocked, with a full AAC or MP3 stream. */
export function soundCloudPlayable(t: SoundCloudRawTrack): boolean {
  if (t.policy === 'SNIP' || t.policy === 'BLOCK') return false;
  if (t.streamable === false) return false;
  if (t.full_duration && t.duration && t.duration < t.full_duration - 1000) return false;
  return pickTranscoding(t) !== null;
}

export function soundCloudToTrack(t: SoundCloudRawTrack, album?: { title: string; artist: string; trackNo?: number }): Track {
  const artist = t.publisher_metadata?.artist?.trim() || t.user?.username?.trim() || 'Unknown Artist';
  const date = t.release_date || t.display_date || t.created_at || '';
  const art = soundCloudArt(t.artwork_url) ?? soundCloudArt(t.user?.avatar_url);
  const title = t.title?.trim() || 'Untitled';
  return {
    id: `${SOUNDCLOUD_PROVIDER}:${t.id}`,
    providerId: SOUNDCLOUD_PROVIDER,
    sourceId: String(t.id),
    kind: 'streaming',
    title,
    artist,
    album: album?.title || t.publisher_metadata?.album_title?.trim() || title,
    albumArtist: album?.artist || artist,
    trackNo: album?.trackNo ?? null,
    discNo: null,
    year: Number(date.slice(0, 4)) || null,
    genre: t.genre?.trim() || null,
    durationSec: Math.round((t.full_duration || t.duration || 0) / 1000) || null,
    hasArtwork: Boolean(art),
    format: 'mp3',
    artworkUrl: art,
  };
}

interface RawPlaylist {
  id: number; title?: string; artwork_url?: string | null; track_count?: number; permalink_url?: string;
  is_album?: boolean; set_type?: string; release_date?: string | null; created_at?: string;
  user?: { username?: string; avatar_url?: string | null };
  tracks?: SoundCloudRawTrack[];
}

function toPlaylist(p: RawPlaylist): SoundCloudPlaylist {
  const first = p.tracks?.find((t) => t.artwork_url)?.artwork_url;
  return {
    id: p.id,
    title: p.title?.trim() || 'Untitled playlist',
    artist: p.user?.username?.trim() || '',
    artworkUrl: soundCloudArt(p.artwork_url ?? first ?? p.user?.avatar_url),
    trackCount: p.track_count ?? p.tracks?.length ?? 0,
    url: p.permalink_url ?? '',
    isAlbum: Boolean(p.is_album || (p.set_type && p.set_type !== 'playlist')),
    year: Number((p.release_date || p.created_at || '').slice(0, 4)) || null,
  };
}

function toUser(u: { id: number; username?: string; avatar_url?: string | null; followers_count?: number; track_count?: number; permalink_url?: string }): SoundCloudUser {
  return {
    id: u.id, name: u.username?.trim() || 'Unknown', avatarUrl: soundCloudArt(u.avatar_url),
    followers: u.followers_count ?? 0, trackCount: u.track_count ?? 0, url: u.permalink_url ?? '',
  };
}

/** Where the 32-character client ID shows up in soundcloud.com's page and scripts. */
const ID_PATTERNS = [
  /"hydratable"\s*:\s*"apiClient"\s*,\s*"data"\s*:\s*\{\s*"id"\s*:\s*"([A-Za-z0-9]{32})"/,
  /\bclient_?[iI]d"?\s*[:=]\s*["']([A-Za-z0-9]{32})["']/,
  /[?&]client_id=([A-Za-z0-9]{32})\b/,
];

/** The client ID in a page or script: the site's inline `apiClient` data, `client_id:"…"`, `"clientId":"…"` or a `?client_id=` address. */
export function clientIdIn(script: string): string | null {
  for (const re of ID_PATTERNS) {
    const m = re.exec(script);
    if (m) return m[1];
  }
  return null;
}

/** A desktop browser's name: with a phone's, soundcloud.com can send its mobile site, which is built differently. */
export const SOUNDCLOUD_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SITE_HEADERS = { 'User-Agent': SOUNDCLOUD_UA, 'Accept-Language': 'en' };

/**
 * Finds the client ID SoundCloud's own web player uses: first in the page itself, then in the scripts it lists
 * (a-v2.sndcdn.com/assets/…js; the ID is in one of the last ones).
 */
export async function findSoundCloudClientId(fetchFn: typeof fetch, siteUrl = SOUNDCLOUD_SITE): Promise<string> {
  let html: string;
  let pageUrl = siteUrl;
  try {
    const res = await fetchFn(siteUrl, { headers: SITE_HEADERS });
    if (!res.ok) throw new Error(`SoundCloud answered ${res.status}`);
    if (res.url) pageUrl = res.url;
    html = await res.text();
  } catch (e) { throw new Error(`Couldn't reach SoundCloud: ${(e as Error).message}`); }
  const inline = clientIdIn(html);
  if (inline) return inline;
  const scripts: string[] = [];
  for (const m of html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+?\.js(?:\?[^"']*)?)["']/g)) {
    try {
      const u = new URL(m[1], pageUrl);
      if (/(^|\.)(sndcdn|soundcloud)\.com$/.test(u.host)) scripts.push(u.toString());
    } catch { /* not an address */ }
  }
  for (const src of scripts.reverse()) {
    try {
      const res = await fetchFn(src, { headers: SITE_HEADERS });
      if (!res.ok) continue;
      const id = clientIdIn(await res.text());
      if (id) return id;
    } catch { /* try the next one */ }
  }
  let host = pageUrl;
  try { host = new URL(pageUrl).host; } catch { /* keep it */ }
  throw new Error(`Couldn't find SoundCloud's client ID: its website may have changed (page ${host}, ${html.length} characters, ${scripts.length} scripts checked)`);
}

export class SoundCloudError extends Error {
  constructor(message: string, readonly status = 0) { super(message); }
}

export interface SoundCloudClientOptions {
  fetch?: typeof fetch;
  baseUrl?: string;
  siteUrl?: string;
  /** A client ID found earlier; when missing or refused, a new one is looked up. */
  clientId?: string | null;
  /** Told about every newly found ID, so it can be kept (and handed to the phone's stream proxy). */
  onClientId?: (id: string) => void;
}

export class SoundCloudClient {
  private readonly fetch: typeof fetch;
  private readonly base: string;
  private id: string | null;
  private finding: Promise<string> | null = null;

  constructor(private o: SoundCloudClientOptions = {}) {
    this.fetch = o.fetch ?? ((...a) => globalThis.fetch(...a));
    this.base = (o.baseUrl ?? SOUNDCLOUD_API).replace(/\/$/, '');
    this.id = o.clientId ?? null;
  }

  get clientId() { return this.id; }

  private newId(): Promise<string> {
    this.finding ??= findSoundCloudClientId(this.fetch, this.o.siteUrl).then((id) => {
      this.id = id; this.o.onClientId?.(id); return id;
    }).finally(() => { this.finding = null; });
    return this.finding;
  }

  /** GET with the client ID; a refused ID (401/403) is looked up again once. */
  async get<T>(path: string, params: Record<string, string | number> = {}): Promise<T> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const id = this.id && attempt === 0 ? this.id : await this.newId();
      const u = new URL(this.base + path);
      for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
      u.searchParams.set('client_id', id);
      let res: Response;
      try { res = await this.fetch(u.toString()); } catch (e) { throw new SoundCloudError(`Couldn't reach SoundCloud: ${(e as Error).message}`); }
      if ((res.status === 401 || res.status === 403) && attempt === 0) { this.id = null; continue; }
      if (res.status === 404) throw new SoundCloudError('Not found on SoundCloud (it may be private or deleted)', 404);
      if (res.status === 429) throw new SoundCloudError('SoundCloud is limiting requests right now; try again in a minute', 429);
      if (!res.ok) throw new SoundCloudError(`SoundCloud answered ${res.status}`, res.status);
      return await res.json() as T;
    }
    throw new SoundCloudError("SoundCloud refused the client ID even after finding a new one", 401);
  }

  private keep(list: SoundCloudRawTrack[]): Track[] {
    return list.filter((t) => t && (t.kind ?? 'track') === 'track' && soundCloudPlayable(t)).map((t) => soundCloudToTrack(t));
  }

  async searchTracks(q: string, offset = 0): Promise<SoundCloudPage<Track>> {
    const r = await this.get<{ collection: SoundCloudRawTrack[]; next_href?: string | null }>('/search/tracks', { q, limit: PAGE, offset });
    return { items: this.keep(r.collection ?? []), next: r.next_href && r.collection?.length ? offset + PAGE : null };
  }

  async searchPlaylists(q: string, offset = 0): Promise<SoundCloudPage<SoundCloudPlaylist>> {
    const r = await this.get<{ collection: RawPlaylist[]; next_href?: string | null }>('/search/playlists', { q, limit: PAGE, offset });
    return { items: (r.collection ?? []).filter((p) => (p.track_count ?? 1) > 0).map(toPlaylist), next: r.next_href && r.collection?.length ? offset + PAGE : null };
  }

  async searchUsers(q: string, offset = 0): Promise<SoundCloudPage<SoundCloudUser>> {
    const r = await this.get<{ collection: Parameters<typeof toUser>[0][]; next_href?: string | null }>('/search/users', { q, limit: PAGE, offset });
    return { items: (r.collection ?? []).map(toUser), next: r.next_href && r.collection?.length ? offset + PAGE : null };
  }

  /** Full songs by id (SoundCloud gives some playlist songs as bare ids), 50 at a time, in the order asked. */
  async tracksByIds(ids: number[]): Promise<SoundCloudRawTrack[]> {
    const out = new Map<number, SoundCloudRawTrack>();
    for (let i = 0; i < ids.length; i += 50) {
      const batch = await this.get<SoundCloudRawTrack[]>('/tracks', { ids: ids.slice(i, i + 50).join(',') });
      for (const t of batch) out.set(t.id, t);
    }
    return ids.map((id) => out.get(id)).filter((t): t is SoundCloudRawTrack => Boolean(t));
  }

  /** A playlist's details and its playable songs (album track numbers when it's an album). */
  async playlist(id: number): Promise<{ playlist: SoundCloudPlaylist; tracks: Track[] }> {
    const p = await this.get<RawPlaylist>(`/playlists/${id}`);
    const raw = p.tracks ?? [];
    const missing = raw.filter((t) => !t.media).map((t) => t.id);
    const full = missing.length ? new Map((await this.tracksByIds(missing)).map((t) => [t.id, t])) : new Map();
    const list = raw.map((t) => (t.media ? t : full.get(t.id))).filter((t): t is SoundCloudRawTrack => Boolean(t));
    const playlist = toPlaylist({ ...p, tracks: list });
    const album = playlist.isAlbum ? { title: playlist.title, artist: playlist.artist } : null;
    const tracks = list.filter(soundCloudPlayable).map((t, i) => soundCloudToTrack(t, album ? { ...album, trackNo: i + 1 } : undefined));
    return { playlist, tracks };
  }

  async user(id: number): Promise<SoundCloudUser> {
    return toUser(await this.get(`/users/${id}`));
  }

  async userTracks(id: number, offset = 0): Promise<SoundCloudPage<Track>> {
    const r = await this.get<{ collection: SoundCloudRawTrack[]; next_href?: string | null }>(`/users/${id}/tracks`, { limit: PAGE, offset });
    return { items: this.keep(r.collection ?? []), next: r.next_href && r.collection?.length ? offset + PAGE : null };
  }

  async userPlaylists(id: number, max = 200): Promise<SoundCloudPlaylist[]> {
    const out: SoundCloudPlaylist[] = [];
    for (let offset = 0; out.length < max; offset += 50) {
      const r = await this.get<{ collection: RawPlaylist[]; next_href?: string | null }>(`/users/${id}/playlists`, { limit: 50, offset });
      out.push(...(r.collection ?? []).map(toPlaylist));
      if (!r.next_href || !r.collection?.length) break;
    }
    return out.slice(0, max);
  }

  /** A user's public liked songs (newest first), playable ones only. */
  async userLikes(id: number, max = 2000): Promise<Track[]> {
    const out: Track[] = [];
    let next: string | null = `/users/${id}/track_likes?limit=200`;
    while (next && out.length < max) {
      const u: URL = new URL(next, this.base + '/');
      const params = Object.fromEntries(u.searchParams.entries());
      delete params.client_id;
      const r: { collection: { track?: SoundCloudRawTrack }[]; next_href?: string | null } = await this.get(u.pathname, params);
      out.push(...this.keep((r.collection ?? []).map((x) => x.track).filter((t): t is SoundCloudRawTrack => Boolean(t))));
      next = r.collection?.length ? r.next_href ?? null : null;
    }
    return out.slice(0, max);
  }

  /** A profile link (soundcloud.com/name, m.soundcloud.com, on.soundcloud.com short links) → the user. */
  async resolveProfile(link: string): Promise<SoundCloudUser> {
    let url = cleanSoundCloudLink(link);
    if (!url) throw new SoundCloudError('Paste a SoundCloud profile link, like soundcloud.com/your-name');
    if (url.startsWith('https://on.soundcloud.com/')) url = await this.expandShortLink(url);
    const r = await this.get<{ kind?: string; id: number; user?: { id: number } }>('/resolve', { url });
    if (r.kind === 'user') return toUser(r as Parameters<typeof toUser>[0]);
    if (r.user?.id) return this.user(r.user.id);
    throw new SoundCloudError("That link isn't a SoundCloud profile");
  }

  /**
   * The app's Share button gives on.soundcloud.com/<code> links, which SoundCloud's /resolve doesn't know: they're
   * redirects to the real soundcloud.com address. Follows the redirect, else reads the address from the page it lands on.
   */
  private async expandShortLink(url: string): Promise<string> {
    let res: Response;
    try { res = await this.fetch(url, { headers: SITE_HEADERS }); } catch (e) { throw new SoundCloudError(`Couldn't reach SoundCloud: ${(e as Error).message}`); }
    if (res.status === 404) throw new SoundCloudError('That SoundCloud share link has expired or is wrong; copy your profile link again', 404);
    const landed = res.url ? cleanSoundCloudLink(res.url) : null;
    if (landed && !landed.startsWith('https://on.soundcloud.com/')) return landed;
    const html = res.ok ? await res.text().catch(() => '') : '';
    const m = html.match(/<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)["']/i)
      ?? html.match(/<meta[^>]+property=["']og:url["'][^>]*content=["']([^"']+)["']/i)
      ?? html.match(/https?:\/\/(?:www\.|m\.)?soundcloud\.com\/[A-Za-z0-9_-][^"'\s<>?#]*/);
    const found = m ? cleanSoundCloudLink(m[1] ?? m[0]) : null;
    if (found && !found.startsWith('https://on.soundcloud.com/')) return found;
    throw new SoundCloudError("Couldn't open that SoundCloud share link; paste your profile address (soundcloud.com/your-name) instead");
  }
}

/** A typed or pasted SoundCloud link, cleaned to https://soundcloud.com/… (null if it isn't one). */
export function cleanSoundCloudLink(text: string): string | null {
  let s = text.trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = `https://${s.replace(/^\/+/, '')}`;
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/^(www|m)\./, '');
  if (host === 'on.soundcloud.com') return `https://on.soundcloud.com${u.pathname}`;
  if (host !== 'soundcloud.com' || u.pathname.length < 2) return null;
  return `https://soundcloud.com${u.pathname.replace(/\/+$/, '')}`;
}

export function isSoundCloudTrack(t: { providerId: string }): boolean {
  return t.providerId === SOUNDCLOUD_PROVIDER;
}

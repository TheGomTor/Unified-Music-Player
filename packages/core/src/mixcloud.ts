import type { Track } from './track';

/**
 * Mixcloud (mixcloud.com): DJ mixes and radio shows. Its public API (api.mixcloud.com) needs no key for searching and
 * reading profiles; mixes play in Mixcloud's official widget player (an external player, like YouTube's), which plays
 * whole mixes. Mixcloud Select (subscriber-only) mixes are left out. A mix's key is "/<user>/<slug>/"; its Tunebridge id
 * is "mixcloud:<user>~<slug>" (no slash, so it's safe in addresses).
 */
export const MIXCLOUD_PROVIDER = 'mixcloud';
export const MIXCLOUD_API = 'https://api.mixcloud.com';
/** The widget's own host (www.mixcloud.com/widget/iframe/ redirects here, and a redirected frame loses autoplay). */
export const MIXCLOUD_WIDGET = 'https://player-widget.mixcloud.com/';
const PAGE = 20;
const SITE = 'https://www.mixcloud.com';

type Pictures = { small?: string; thumbnail?: string; medium?: string; large?: string; '320wx320h'?: string; extra_large?: string; '640wx640h'?: string } | null | undefined;

export interface MixcloudRawUser { key?: string; username?: string; name?: string; pictures?: Pictures; follower_count?: number; cloudcast_count?: number; city?: string; country?: string }

export interface MixcloudRawMix {
  key?: string;
  name?: string;
  url?: string;
  user?: MixcloudRawUser;
  pictures?: Pictures;
  audio_length?: number;
  created_time?: string;
  tags?: { name?: string }[];
  play_count?: number;
  is_exclusive?: boolean;
  is_select?: boolean;
  hidden_stats?: boolean;
}

export interface MixcloudUser { username: string; name: string; avatarUrl: string | null; followers: number; mixCount: number; place: string; url: string }
export interface MixcloudPage<T> { items: T[]; next: number | null }

const pic = (p: Pictures): string | null => p?.['640wx640h'] ?? p?.extra_large ?? p?.large ?? p?.['320wx320h'] ?? p?.medium ?? p?.thumbnail ?? null;

/** "/dj/mix-name/" → "dj~mix-name" (and back). Null when the key isn't a mix key. */
export function mixcloudSourceId(key: string | undefined): string | null {
  const parts = (key ?? '').split('/').filter(Boolean);
  if (parts.length !== 2 || !parts.every((p) => /^[\w.%-]+$/.test(p))) return null;
  return `${parts[0]}~${parts[1]}`;
}
export function mixcloudKey(sourceId: string): string {
  const [user, slug] = sourceId.split('~');
  return `/${user}/${slug}/`;
}
export const isMixcloudTrack = (t: Pick<Track, 'providerId'>) => t.providerId === MIXCLOUD_PROVIDER;

/** Anyone can hear the whole mix: not Mixcloud Select / exclusive, and a real mix key. */
export function mixcloudPlayable(m: MixcloudRawMix): boolean {
  return Boolean(m && mixcloudSourceId(m.key) && !m.is_exclusive && !m.is_select);
}

export function mixcloudToTrack(m: MixcloudRawMix): Track {
  const sourceId = mixcloudSourceId(m.key)!;
  const artist = m.user?.name?.trim() || m.user?.username?.trim() || 'Unknown DJ';
  const title = m.name?.trim() || 'Untitled mix';
  const art = pic(m.pictures) ?? pic(m.user?.pictures);
  return {
    id: `${MIXCLOUD_PROVIDER}:${sourceId}`,
    providerId: MIXCLOUD_PROVIDER,
    sourceId,
    kind: 'streaming',
    title,
    artist,
    album: title,
    albumArtist: artist,
    trackNo: null,
    discNo: null,
    year: Number((m.created_time ?? '').slice(0, 4)) || null,
    genre: m.tags?.map((t) => t.name?.trim()).filter(Boolean).join('; ') || null,
    durationSec: m.audio_length && m.audio_length > 0 ? Math.round(m.audio_length) : null,
    hasArtwork: Boolean(art),
    format: 'mixcloud',
    artworkUrl: art,
  };
}

function toUser(u: MixcloudRawUser): MixcloudUser {
  const username = u.username ?? (u.key ?? '').split('/').filter(Boolean)[0] ?? '';
  return {
    username,
    name: u.name?.trim() || username || 'Unknown',
    avatarUrl: pic(u.pictures),
    followers: u.follower_count ?? 0,
    mixCount: u.cloudcast_count ?? 0,
    place: [u.city, u.country].filter(Boolean).join(', '),
    url: username ? `${SITE}/${username}/` : '',
  };
}

/** The widget address for a mix: Mixcloud's own player, without its cover (the app shows the cover). */
export function mixcloudWidgetUrl(sourceId: string): string {
  const q = new URLSearchParams({ feed: mixcloudKey(sourceId), hide_cover: '1', mini: '1', hide_artwork: '1' });
  return `${MIXCLOUD_WIDGET}?${q}`;
}

export class MixcloudError extends Error {
  constructor(message: string, readonly status = 0) { super(message); }
}

export interface MixcloudClientOptions { fetch?: typeof fetch; baseUrl?: string }

interface Listing<T> { data?: T[]; paging?: { next?: string } }

export class MixcloudClient {
  private readonly fetchFn: typeof fetch;
  private readonly base: string;
  constructor(opts: MixcloudClientOptions = {}) {
    // Called unbound: window.fetch throws "Illegal invocation" as a method.
    const f = opts.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
    this.fetchFn = f;
    this.base = (opts.baseUrl ?? MIXCLOUD_API).replace(/\/+$/, '');
  }

  private async get<T>(path: string, params: Record<string, string | number> = {}): Promise<T> {
    const u = new URL(`${this.base}${path}`);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
    let res: Response;
    try { res = await this.fetchFn(u.toString(), { headers: { Accept: 'application/json' } }); }
    catch (e) { throw new MixcloudError(`Couldn't reach Mixcloud: ${e instanceof Error ? e.message : e}`); }
    if (res.status === 404) throw new MixcloudError('Not found on Mixcloud', 404);
    if (res.status === 403 || res.status === 429) throw new MixcloudError('Mixcloud says too many requests. Try again in a minute.', res.status);
    if (!res.ok) throw new MixcloudError(`Mixcloud error ${res.status}`, res.status);
    return res.json() as Promise<T>;
  }

  private page<R, T>(doc: Listing<R>, offset: number, map: (r: R) => T | null): MixcloudPage<T> {
    const raw = doc.data ?? [];
    const items = raw.map(map).filter((x): x is T => x !== null);
    return { items, next: doc.paging?.next && raw.length > 0 ? offset + raw.length : null };
  }

  private mixes = (m: MixcloudRawMix) => (mixcloudPlayable(m) ? mixcloudToTrack(m) : null);

  async searchMixes(query: string, offset = 0): Promise<MixcloudPage<Track>> {
    const doc = await this.get<Listing<MixcloudRawMix>>('/search/', { q: query, type: 'cloudcast', limit: PAGE, offset });
    return this.page(doc, offset, this.mixes);
  }

  async searchUsers(query: string, offset = 0): Promise<MixcloudPage<MixcloudUser>> {
    const doc = await this.get<Listing<MixcloudRawUser>>('/search/', { q: query, type: 'user', limit: PAGE, offset });
    return this.page(doc, offset, (u) => (u.username || u.key ? toUser(u) : null));
  }

  async user(username: string): Promise<MixcloudUser> {
    return toUser(await this.get<MixcloudRawUser>(`/${encodeURIComponent(username)}/`));
  }

  async userMixes(username: string, offset = 0): Promise<MixcloudPage<Track>> {
    const doc = await this.get<Listing<MixcloudRawMix>>(`/${encodeURIComponent(username)}/cloudcasts/`, { limit: PAGE, offset });
    return this.page(doc, offset, this.mixes);
  }
}

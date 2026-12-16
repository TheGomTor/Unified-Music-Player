import type { Track } from './track';

/**
 * Audius (audius.co): a free, open music platform with a public API that needs no key, only an app name. Every song
 * anyone can stream is a full song; gated ones (for purchase, or for followers / supporters only) are left out.
 * Songs play in Tunebridge's own player through the phone's /_ump_audius_/<id> proxy (so EQ, crossfade and the
 * visualizer work), which asks the API's /tracks/<id>/stream (a redirect to the file on an Audius content node).
 */
export const AUDIUS_PROVIDER = 'audius';
export const AUDIUS_API = 'https://api.audius.co/v1';
export const AUDIUS_APP_NAME = 'Tunebridge';
const PAGE = 20;

type Sizes = { '150x150'?: string | null; '480x480'?: string | null; '1000x1000'?: string | null } | null | undefined;

export interface AudiusRawUser {
  id: string;
  name?: string;
  handle?: string;
  profile_picture?: Sizes;
  follower_count?: number;
  track_count?: number;
  is_deactivated?: boolean;
}

export interface AudiusRawTrack {
  id: string;
  title?: string;
  duration?: number;
  genre?: string | null;
  mood?: string | null;
  release_date?: string | null;
  artwork?: Sizes;
  permalink?: string;
  is_streamable?: boolean;
  is_stream_gated?: boolean;
  stream_conditions?: unknown;
  is_delete?: boolean;
  is_unlisted?: boolean;
  user?: AudiusRawUser;
  play_count?: number;
}

interface AudiusRawPlaylist {
  id: string;
  playlist_name?: string;
  artwork?: Sizes;
  user?: AudiusRawUser;
  track_count?: number;
  total_play_count?: number;
  is_album?: boolean;
  permalink?: string;
  release_date?: string | null;
  created_at?: string | null;
  is_private?: boolean;
  is_stream_gated?: boolean;
}

export interface AudiusPlaylist {
  id: string;
  title: string;
  artist: string;
  artworkUrl: string | null;
  trackCount: number;
  url: string;
  isAlbum: boolean;
  year: number | null;
}

export interface AudiusUser {
  id: string;
  name: string;
  handle: string;
  avatarUrl: string | null;
  followers: number;
  trackCount: number;
  url: string;
}

export interface AudiusPage<T> { items: T[]; next: number | null }

const SITE = 'https://audius.co';
const pic = (s: Sizes, big = false): string | null => (big ? s?.['1000x1000'] : null) ?? s?.['480x480'] ?? s?.['1000x1000'] ?? s?.['150x150'] ?? null;
const link = (permalink: string | undefined) => (permalink ? `${SITE}${permalink.startsWith('/') ? '' : '/'}${permalink}` : '');

/** Whether anyone can hear the whole song: streamable, not gated (purchase, follow, tip, NFT), not deleted. */
export function audiusPlayable(t: AudiusRawTrack): boolean {
  if (!t || !t.id || t.is_delete) return false;
  if (t.is_streamable === false) return false;
  if (t.is_stream_gated || (t.stream_conditions != null && Object.keys(t.stream_conditions as object).length > 0)) return false;
  return true;
}

export function audiusToTrack(t: AudiusRawTrack, album?: { title: string; artist: string; trackNo?: number }): Track {
  const artist = t.user?.name?.trim() || t.user?.handle?.trim() || 'Unknown Artist';
  const title = t.title?.trim() || 'Untitled';
  const art = pic(t.artwork) ?? pic(t.user?.profile_picture);
  return {
    id: `${AUDIUS_PROVIDER}:${t.id}`,
    providerId: AUDIUS_PROVIDER,
    sourceId: t.id,
    kind: 'streaming',
    title,
    artist,
    album: album?.title || title,
    albumArtist: album?.artist || artist,
    trackNo: album?.trackNo ?? null,
    discNo: null,
    year: Number((t.release_date ?? '').slice(0, 4)) || null,
    genre: t.genre?.trim() || null,
    durationSec: t.duration && t.duration > 0 ? Math.round(t.duration) : null,
    hasArtwork: Boolean(art),
    format: 'mp3',
    artworkUrl: art,
  };
}

function toPlaylist(p: AudiusRawPlaylist): AudiusPlaylist {
  return {
    id: p.id,
    title: p.playlist_name?.trim() || 'Untitled playlist',
    artist: p.user?.name?.trim() || p.user?.handle?.trim() || '',
    artworkUrl: pic(p.artwork) ?? pic(p.user?.profile_picture),
    trackCount: p.track_count ?? 0,
    url: link(p.permalink),
    isAlbum: Boolean(p.is_album),
    year: Number((p.release_date || p.created_at || '').slice(0, 4)) || null,
  };
}

function toUser(u: AudiusRawUser): AudiusUser {
  return {
    id: u.id,
    name: u.name?.trim() || u.handle?.trim() || 'Unknown',
    handle: u.handle ?? '',
    avatarUrl: pic(u.profile_picture),
    followers: u.follower_count ?? 0,
    trackCount: u.track_count ?? 0,
    url: u.handle ? `${SITE}/${u.handle}` : '',
  };
}

export class AudiusError extends Error {
  constructor(message: string, readonly status = 0) { super(message); }
}

export interface AudiusClientOptions {
  fetch?: typeof fetch;
  baseUrl?: string;
  appName?: string;
}

/** The address a song streams from (the API redirects it to the file); the phone's proxy fetches it. */
export function audiusStreamUrl(id: string, base = AUDIUS_API, appName = AUDIUS_APP_NAME): string {
  return `${base.replace(/\/$/, '')}/tracks/${encodeURIComponent(id)}/stream?app_name=${encodeURIComponent(appName)}`;
}

export class AudiusClient {
  private readonly fetch: typeof fetch;
  private readonly base: string;
  private readonly app: string;

  constructor(o: AudiusClientOptions = {}) {
    this.fetch = o.fetch ?? ((...a) => globalThis.fetch(...a));
    this.base = (o.baseUrl ?? AUDIUS_API).replace(/\/$/, '');
    this.app = o.appName ?? AUDIUS_APP_NAME;
  }

  async get<T>(path: string, params: Record<string, string | number> = {}): Promise<T> {
    const u = new URL(this.base + path);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
    u.searchParams.set('app_name', this.app);
    let res: Response;
    try { res = await this.fetch(u.toString()); } catch (e) { throw new AudiusError(`Couldn't reach Audius: ${(e as Error).message}`); }
    if (res.status === 404) throw new AudiusError('Not found on Audius (it may be private or deleted)', 404);
    if (res.status === 429) throw new AudiusError('Audius is limiting requests right now; try again in a minute', 429);
    if (!res.ok) throw new AudiusError(`Audius answered ${res.status}`, res.status);
    const body = await res.json() as { data?: T };
    return (body.data ?? ([] as unknown)) as T;
  }

  private keep(list: AudiusRawTrack[]): Track[] {
    return (list ?? []).filter(audiusPlayable).map((t) => audiusToTrack(t));
  }

  private page<T>(raw: unknown[], items: T[], offset: number): AudiusPage<T> {
    return { items, next: raw.length >= PAGE ? offset + PAGE : null };
  }

  async searchTracks(q: string, offset = 0): Promise<AudiusPage<Track>> {
    const r = await this.get<AudiusRawTrack[]>('/tracks/search', { query: q, limit: PAGE, offset });
    return this.page(r, this.keep(r), offset);
  }

  async searchPlaylists(q: string, offset = 0): Promise<AudiusPage<AudiusPlaylist>> {
    const r = await this.get<AudiusRawPlaylist[]>('/playlists/search', { query: q, limit: PAGE, offset });
    return this.page(r, r.filter((p) => !p.is_private && (p.track_count ?? 1) > 0).map(toPlaylist), offset);
  }

  async searchUsers(q: string, offset = 0): Promise<AudiusPage<AudiusUser>> {
    const r = await this.get<AudiusRawUser[]>('/users/search', { query: q, limit: PAGE, offset });
    return this.page(r, r.filter((u) => !u.is_deactivated).map(toUser), offset);
  }

  /** A playlist or album with its playable songs (albums get track numbers). */
  async playlist(id: string): Promise<{ playlist: AudiusPlaylist; tracks: Track[]; leftOut: number }> {
    const [info, raw] = await Promise.all([
      this.get<AudiusRawPlaylist[] | AudiusRawPlaylist>(`/playlists/${encodeURIComponent(id)}`),
      this.get<AudiusRawTrack[]>(`/playlists/${encodeURIComponent(id)}/tracks`),
    ]);
    const p = Array.isArray(info) ? info[0] : info;
    if (!p) throw new AudiusError('Not found on Audius (it may be private or deleted)', 404);
    const playlist = { ...toPlaylist(p), trackCount: raw.length };
    const album = playlist.isAlbum ? { title: playlist.title, artist: playlist.artist } : null;
    const ok = raw.filter(audiusPlayable);
    const tracks = ok.map((t, i) => audiusToTrack(t, album ? { ...album, trackNo: i + 1 } : undefined));
    return { playlist, tracks, leftOut: raw.length - ok.length };
  }

  async user(id: string): Promise<AudiusUser> {
    return toUser(await this.get<AudiusRawUser>(`/users/${encodeURIComponent(id)}`));
  }

  async userTracks(id: string, offset = 0): Promise<AudiusPage<Track>> {
    const r = await this.get<AudiusRawTrack[]>(`/users/${encodeURIComponent(id)}/tracks`, { limit: PAGE, offset, sort: 'date' });
    return this.page(r, this.keep(r), offset);
  }

  /** A user's playlists and albums (up to 100 of each). */
  async userPlaylists(id: string): Promise<AudiusPlaylist[]> {
    const [lists, albums] = await Promise.all([
      this.get<AudiusRawPlaylist[]>(`/users/${encodeURIComponent(id)}/playlists`, { limit: 100 }).catch(() => [] as AudiusRawPlaylist[]),
      this.get<AudiusRawPlaylist[]>(`/users/${encodeURIComponent(id)}/albums`, { limit: 100 }).catch(() => [] as AudiusRawPlaylist[]),
    ]);
    const seen = new Set<string>();
    return [...albums, ...lists].filter((p) => !p.is_private && !seen.has(p.id) && (seen.add(p.id), true)).map(toPlaylist);
  }
}

export function isAudiusTrack(t: { providerId: string }): boolean {
  return t.providerId === AUDIUS_PROVIDER;
}

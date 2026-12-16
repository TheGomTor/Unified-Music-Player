import type { Track } from './track';

/**
 * TIDAL API (openapi.tidal.com/v2, JSON:API) client: search, albums, the user's favourite tracks, and
 * conversion to our Track model. Pure: the token comes from a callback and fetch is injected. Playback
 * isn't here: on Android, TIDAL songs play through TIDAL's own player SDK (TidalPlugin.kt).
 */

export const TIDAL_PROVIDER = 'tidal';
export const isTidalTrack = (t: { providerId: string }) => t.providerId === TIDAL_PROVIDER;
/** Results per search page (TIDAL pages by cursor). */
export const TIDAL_PAGE = 20;
/** Where TIDAL's sign-in comes back to (must be added to the app in the TIDAL developer dashboard). */
export const TIDAL_REDIRECT_URI = 'unifiedplayer://tidal-callback';
/** Permissions asked at sign-in: search, reading favourites and playlists, and playing full songs. */
export const TIDAL_SCOPES = ['search.read', 'collection.read', 'playlists.read', 'playback', 'user.read', 'entitlements.read'];

export class TidalError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

/** One JSON:API resource. */
interface Res {
  id: string;
  type: string;
  attributes?: Record<string, unknown>;
  relationships?: Record<string, { data?: Ref | Ref[] | null }>;
}
interface Ref { id: string; type: string; meta?: Record<string, unknown> }
interface Doc { data: Res | Ref[] | Res[] | null; included?: Res[]; links?: { next?: string } }

export interface TidalSong { track: Track; artworkUrl: string | null }
export interface TidalAlbum { id: string; title: string; artist: string; year: number | null; trackCount: number | null; artworkUrl: string | null }
/** `next`: cursor for the following page, null at the end. */
export interface TidalPage<T> { items: T[]; next: string | null }

/** "PT3M5S" → 185. */
export function isoDurationSec(d: unknown): number | null {
  if (typeof d === 'number') return Math.round(d);
  if (typeof d !== 'string') return null;
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?$/.exec(d);
  if (!m) return null;
  const [, dd, h, mi, s] = m;
  return Math.round(Number(dd ?? 0) * 86400 + Number(h ?? 0) * 3600 + Number(mi ?? 0) * 60 + Number(s ?? 0));
}

const yearOf = (d: unknown) => (typeof d === 'string' ? Number(d.slice(0, 4)) || null : null);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const refs = (r: Res | undefined, rel: string): Ref[] => {
  const d = r?.relationships?.[rel]?.data;
  return Array.isArray(d) ? d : d ? [d] : [];
};
/** The cursor from a `links.next` like "/…?page[cursor]=abc". */
export function nextCursor(doc: Doc): string | null {
  const n = doc.links?.next;
  if (!n) return null;
  try { return new URL(n, 'https://x').searchParams.get('page[cursor]'); } catch { return null; }
}

/** Mid-sized cover (~320 px) from an artwork resource. */
export function pickArtwork(art: Res | undefined, want = 320): string | null {
  const files = (art?.attributes?.files as { href: string; meta?: { width?: number } }[] | undefined) ?? [];
  if (!files.length) return null;
  const sized = files.filter((f) => f.meta?.width);
  if (!sized.length) return files[0].href;
  return [...sized].sort((a, b) => Math.abs((a.meta!.width ?? 0) - want) - Math.abs((b.meta!.width ?? 0) - want))[0].href;
}

/** Resources by "type:id", from `data` and `included`. */
class Pool {
  private m = new Map<string, Res>();
  add(list: (Res | Ref)[] | undefined) { for (const r of list ?? []) if ('attributes' in r || 'relationships' in r) this.m.set(`${r.type}:${r.id}`, r as Res); }
  get(type: string, id: string) { return this.m.get(`${type}:${id}`); }
}

export function tidalToTrack(t: Res, o: { artists: string[]; album?: Res; albumArtist?: string | null; trackNo?: number | null; discNo?: number | null; hasArtwork: boolean }): Track {
  const a = t.attributes ?? {};
  const version = str(a.version);
  const title = (str(a.title) || 'Untitled') + (version && !str(a.title).includes(version) ? ` (${version})` : '');
  return {
    id: `${TIDAL_PROVIDER}:${t.id}`,
    providerId: TIDAL_PROVIDER,
    sourceId: t.id,
    kind: 'streaming',
    title,
    artist: o.artists.join(', ') || 'Unknown artist',
    album: str(o.album?.attributes?.title) || title,
    albumArtist: o.albumArtist ?? o.artists[0] ?? null,
    trackNo: o.trackNo ?? null,
    discNo: o.discNo ?? null,
    year: yearOf(o.album?.attributes?.releaseDate),
    genre: null,
    durationSec: isoDurationSec(a.duration),
    hasArtwork: o.hasArtwork,
    format: 'tidal',
  };
}

export interface TidalConfig {
  /** Current access token (the native SDK refreshes it); null = not signed in. */
  token: () => Promise<string | null>;
  baseUrl?: string;
}

/** filter[id] takes a list; keep each request small. */
const BATCH = 20;

export class TidalClient {
  private base: string;
  constructor(private cfg: TidalConfig, private fetchFn: typeof fetch = (...a) => fetch(...a)) {
    this.base = (cfg.baseUrl ?? 'https://openapi.tidal.com/v2').replace(/\/$/, '');
  }

  private async get(path: string, params: Record<string, string | undefined> = {}): Promise<Doc> {
    const token = await this.cfg.token();
    if (!token) throw new TidalError('Sign in to TIDAL in Settings first', 401);
    const url = new URL(this.base + path);
    for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);
    let res: Response;
    try {
      res = await this.fetchFn(url.toString(), { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.api+json' } });
    } catch {
      throw new TidalError("Couldn't reach TIDAL. Check your connection.", 0);
    }
    if (!res.ok) {
      let msg = '';
      try { msg = ((await res.json()) as { errors?: { detail?: string }[] }).errors?.[0]?.detail ?? ''; } catch { /* not JSON */ }
      if (res.status === 401) throw new TidalError('Your TIDAL sign-in expired. Sign in again in Settings.', 401);
      if (res.status === 403) throw new TidalError(msg ? `TIDAL refused: ${msg}` : 'TIDAL refused the request. Check the app\'s permissions in the TIDAL developer dashboard.', 403);
      if (res.status === 429) throw new TidalError('TIDAL says too many requests. Try again in a minute.', 429);
      throw new TidalError(msg || `TIDAL error ${res.status}`, res.status);
    }
    return res.json() as Promise<Doc>;
  }

  /** Albums (with artists and cover) by id. */
  private async albums(ids: string[], pool: Pool) {
    const batches: string[][] = [];
    for (let i = 0; i < ids.length; i += BATCH) batches.push(ids.slice(i, i + BATCH));
    await Promise.all(batches.map(async (b) => {
      const doc = await this.get('/albums', { 'filter[id]': b.join(','), include: 'artists,coverArt' });
      pool.add(doc.data as Res[]);
      pool.add(doc.included);
    }));
  }

  /** Whether TIDAL accepts `albums.coverArt` in a tracks request (turned off after a 400). */
  private nestedInclude = true;

  /** Tracks (with artists and albums) by id, then those albums' covers. */
  private async tracks(ids: string[], pool: Pool) {
    // Batches in parallel; album covers in the same request (one round trip less) unless TIDAL refused that before.
    const batches: string[][] = [];
    for (let i = 0; i < ids.length; i += BATCH) batches.push(ids.slice(i, i + BATCH));
    const one = async (b: string[]) => {
      const params = (include: string) => ({ 'filter[id]': b.join(','), include });
      let doc: Doc;
      if (this.nestedInclude) {
        try { doc = await this.get('/tracks', params('artists,albums,albums.coverArt')); }
        catch (e) {
          if (!(e instanceof TidalError) || e.status !== 400) throw e;
          this.nestedInclude = false;
          doc = await this.get('/tracks', params('artists,albums'));
        }
      } else doc = await this.get('/tracks', params('artists,albums'));
      pool.add(doc.data as Res[]);
      pool.add(doc.included);
    };
    await Promise.all(batches.map(one));
    const albumIds = [...new Set(ids.flatMap((id) => refs(pool.get('tracks', id), 'albums').map((r) => r.id)))].filter((id) => !pool.get('albums', id)?.relationships?.coverArt?.data);
    if (albumIds.length) await this.albums(albumIds, pool);
  }

  private names(r: Res | undefined, pool: Pool) {
    return refs(r, 'artists').map((a) => str(pool.get('artists', a.id)?.attributes?.name)).filter(Boolean);
  }

  private cover(album: Res | undefined, pool: Pool) {
    const art = refs(album, 'coverArt')[0];
    return art ? pickArtwork(pool.get('artworks', art.id)) : null;
  }

  private song(id: string, pool: Pool, pos?: { trackNo?: number | null; discNo?: number | null }, albumHint?: Res): TidalSong | null {
    const t = pool.get('tracks', id);
    if (!t) return null;
    const album = albumHint ?? pool.get('albums', refs(t, 'albums')[0]?.id ?? '');
    const artworkUrl = this.cover(album, pool);
    const albumArtist = this.names(album, pool)[0] ?? null;
    return { track: tidalToTrack(t, { artists: this.names(t, pool), album, albumArtist, trackNo: pos?.trackNo, discNo: pos?.discNo, hasArtwork: Boolean(artworkUrl) }), artworkUrl };
  }

  private toAlbum(a: Res, pool: Pool): TidalAlbum {
    const at = a.attributes ?? {};
    return {
      id: a.id, title: str(at.title) || 'Untitled', artist: this.names(a, pool).join(', '), year: yearOf(at.releaseDate),
      trackCount: typeof at.numberOfItems === 'number' ? at.numberOfItems : null, artworkUrl: this.cover(a, pool),
    };
  }

  private searchIds = new Map<string, Promise<string | null>>();

  /**
   * The opaque id of the search results for a query: `/searchResults?filter[query]=…` returns exactly one searchResults
   * resource, whose tracks/albums relationships are then paged. (Putting the query in the path is refused as
   * "Invalid resource ID".) Cached per query for the session; a failed lookup is retried next time.
   */
  private searchId(query: string): Promise<string | null> {
    const key = query.trim().toLowerCase();
    let p = this.searchIds.get(key);
    if (!p) {
      p = this.get('/searchResults', { 'filter[query]': query.trim() }).then((doc) => {
        const list = Array.isArray(doc.data) ? (doc.data as Ref[]) : doc.data ? [doc.data as Ref] : [];
        return list.find((r) => r.type === 'searchResults')?.id ?? null;
      });
      p.catch(() => this.searchIds.delete(key));
      this.searchIds.set(key, p);
      if (this.searchIds.size > 30) this.searchIds.delete(this.searchIds.keys().next().value!);
    }
    return p;
  }

  async searchSongs(query: string, cursor?: string | null): Promise<TidalPage<TidalSong>> {
    const sid = await this.searchId(query);
    if (!sid) return { items: [], next: null };
    const doc = await this.get(`/searchResults/${encodeURIComponent(sid)}/relationships/tracks`, { 'page[cursor]': cursor ?? undefined });
    const ids = (doc.data as Ref[]).filter((r) => r.type === 'tracks').map((r) => r.id);
    const pool = new Pool();
    await this.tracks(ids, pool);
    return { items: ids.map((id) => this.song(id, pool)).filter((s): s is TidalSong => s !== null), next: nextCursor(doc) };
  }

  async searchAlbums(query: string, cursor?: string | null): Promise<TidalPage<TidalAlbum>> {
    const sid = await this.searchId(query);
    if (!sid) return { items: [], next: null };
    const doc = await this.get(`/searchResults/${encodeURIComponent(sid)}/relationships/albums`, { 'page[cursor]': cursor ?? undefined });
    const ids = (doc.data as Ref[]).filter((r) => r.type === 'albums').map((r) => r.id);
    const pool = new Pool();
    if (ids.length) await this.albums(ids, pool);
    return { items: ids.map((id) => pool.get('albums', id)).filter((a): a is Res => Boolean(a)).map((a) => this.toAlbum(a, pool)), next: nextCursor(doc) };
  }

  /** Every song of an album, in order. */
  async albumSongs(albumId: string): Promise<TidalSong[]> {
    const pool = new Pool();
    await this.albums([albumId], pool);
    const album = pool.get('albums', albumId);
    const items: Ref[] = [];
    for (let cursor: string | null = null, first = true; first || cursor; first = false) {
      const doc = await this.get(`/albums/${encodeURIComponent(albumId)}/relationships/items`, { 'page[cursor]': cursor ?? undefined });
      const page = (doc.data as Ref[]).filter((r) => r.type === 'tracks');
      items.push(...page);
      cursor = page.length ? nextCursor(doc) : null;
    }
    await this.tracks(items.map((r) => r.id), pool);
    return items
      .map((r) => this.song(r.id, pool, { trackNo: Number(r.meta?.trackNumber) || null, discNo: Number(r.meta?.volumeNumber) || null }, album))
      .filter((s): s is TidalSong => s !== null);
  }

  /** The signed-in user's favourite tracks ("My Collection"). The API names the user's collection `me`, not by user id. */
  async likedSongs(onProgress?: (n: number) => void): Promise<TidalSong[]> {
    const ids: string[] = [];
    for (let cursor: string | null = null, first = true; first || cursor; first = false) {
      const doc = await this.get('/userCollectionTracks/me/relationships/items', { 'page[cursor]': cursor ?? undefined, sort: '-addedAt' });
      const page = (doc.data as Ref[]).filter((r) => r.type === 'tracks');
      ids.push(...page.map((r) => r.id));
      onProgress?.(ids.length);
      cursor = page.length ? nextCursor(doc) : null;
    }
    const pool = new Pool();
    await this.tracks(ids, pool);
    return ids.map((id) => this.song(id, pool)).filter((s): s is TidalSong => s !== null);
  }
}

/** A TIDAL client ID as shown in the developer dashboard: letters and numbers, no spaces. */
export function isTidalClientId(id: string): boolean {
  return /^[A-Za-z0-9]{8,64}$/.test(id.trim());
}

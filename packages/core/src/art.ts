import type { Track } from './track';
import { normalizeText } from './catalog';
import { albumArtistOf, albumKey } from './browse';

/**
 * Finding cover art for songs that have none, from MusicBrainz (which album is it?) and the
 * Cover Art Archive (its front cover). Pure logic with injected fetch/clock, shared by the server
 * and the phone app. Found covers are kept in the app; music files are never changed.
 */

/** One search: an album (all its songs share the cover) or a single song without a usable album. */
export interface ArtTarget {
  key: string;
  artist: string;
  album: string | null;
  title: string | null;
  trackIds: string[];
}

/** Remembered result of a search, so the same album isn't searched on every scan. */
export interface ArtLookup {
  key: string;
  status: 'found' | 'none';
  hash: string | null;
  checkedAt: string;
}

export interface ArtImage { data: Uint8Array; mime: string }

export interface ArtStatus {
  enabled: boolean;
  running: boolean;
  /** Songs that have a downloaded cover. */
  found: number;
  /** Songs still without any cover. */
  missing: number;
  lastRunAt: string | null;
  lastError: string | null;
}

const UNKNOWN = new Set(['', 'unknown artist', 'unknown album', '<unknown>', 'various artists']);
const known = (s: string | null | undefined) => Boolean(s && !UNKNOWN.has(normalizeText(s.trim())));

/** "Not found" is retried after this long, in case the database gained the album. */
export const ART_RETRY_NONE_MS = 30 * 24 * 3600 * 1000;

/** Group songs without artwork into searches: one per album, or one per song when the album is unknown. */
export function planArtTargets(tracks: Track[]): ArtTarget[] {
  const out = new Map<string, ArtTarget>();
  for (const t of tracks) {
    if (t.hasArtwork) continue;
    const artist = albumArtistOf(t)?.trim() ?? '';
    const songArtist = t.artist?.trim() ?? '';
    let target: ArtTarget | null = null;
    if (known(t.album) && known(artist)) {
      target = { key: `album:${albumKey(artist, t.album)}`, artist, album: t.album.trim(), title: null, trackIds: [] };
    } else if (known(t.title) && known(songArtist)) {
      target = { key: `song:${albumKey(songArtist, t.title)}`, artist: songArtist, album: null, title: t.title.trim(), trackIds: [] };
    }
    if (!target) continue;
    const existing = out.get(target.key);
    (existing ?? (out.set(target.key, target), target)).trackIds.push(t.id);
  }
  return [...out.values()];
}

/** Whether a target needs a network search (vs. reusing a remembered result). */
export function needsLookup(l: ArtLookup | null | undefined, now: number): boolean {
  if (!l) return true;
  if (l.status === 'found') return !l.hash;
  return now - Date.parse(l.checkedAt) > ART_RETRY_NONE_MS;
}

/** Quote a value for a MusicBrainz (Lucene) query. */
export function luceneQuote(s: string): string {
  return `"${s.replace(/[\\"]/g, (c) => `\\${c}`)}"`;
}

/** Loose name match: same words ignoring accents, case and punctuation, or one contains the other. */
export function sameName(a: string, b: string): boolean {
  const n = (s: string) => normalizeText(s).replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/^the /, '').trim();
  const x = n(a), y = n(b);
  return Boolean(x && y) && (x === y || x.includes(y) || y.includes(x));
}

interface MbCredit { name?: string; artist?: { name?: string } }
const creditName = (c?: MbCredit[]) => (c ?? []).map((x) => x.name ?? x.artist?.name ?? '').join(' ');

export class CoverArtError extends Error {}

export interface CoverArtClientOptions {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  musicBrainzUrl?: string;
  coverArtUrl?: string;
  /** Sent where the platform allows it (not in browsers); MusicBrainz asks clients to identify themselves. */
  userAgent?: string;
  /** Minimum gap between MusicBrainz requests (their limit is 1 per second). */
  minIntervalMs?: number;
}

export class CoverArtClient {
  private readonly fetch: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly mb: string;
  private readonly caa: string;
  private readonly interval: number;
  private nextAt = 0;

  constructor(private o: CoverArtClientOptions = {}) {
    this.fetch = o.fetch ?? ((...a) => globalThis.fetch(...a));
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = o.now ?? Date.now;
    this.mb = (o.musicBrainzUrl ?? 'https://musicbrainz.org/ws/2').replace(/\/$/, '');
    this.caa = (o.coverArtUrl ?? 'https://coverartarchive.org').replace(/\/$/, '');
    this.interval = o.minIntervalMs ?? 1100;
  }

  /** Front cover for a target, or null if MusicBrainz has no confident match with a cover. Throws CoverArtError on network/server trouble. */
  async find(t: ArtTarget): Promise<ArtImage | null> {
    const groups = t.album ? await this.albumGroups(t.artist, t.album) : await this.songGroups(t.artist, t.title ?? '');
    for (const id of groups.slice(0, 3)) {
      const img = await this.cover(id);
      if (img) return img;
    }
    return null;
  }

  private async albumGroups(artist: string, album: string): Promise<string[]> {
    const q = `releasegroup:${luceneQuote(album)} AND artist:${luceneQuote(artist)}`;
    const r = await this.mbGet<{ 'release-groups'?: { id: string; score?: number; title?: string; 'artist-credit'?: MbCredit[] }[] }>('release-group', q);
    return (r['release-groups'] ?? [])
      .filter((g) => (g.score ?? 0) >= 85 && sameName(g.title ?? '', album) && sameName(creditName(g['artist-credit']), artist))
      .map((g) => g.id);
  }

  private async songGroups(artist: string, title: string): Promise<string[]> {
    const q = `recording:${luceneQuote(title)} AND artist:${luceneQuote(artist)}`;
    type Rec = { score?: number; title?: string; 'artist-credit'?: MbCredit[]; releases?: { 'release-group'?: { id?: string; 'primary-type'?: string } }[] };
    const r = await this.mbGet<{ recordings?: Rec[] }>('recording', q);
    const ids: string[] = [];
    for (const rec of r.recordings ?? []) {
      if ((rec.score ?? 0) < 85 || !sameName(rec.title ?? '', title) || !sameName(creditName(rec['artist-credit']), artist)) continue;
      // Prefer the song's own albums/singles over compilations.
      const rgs = (rec.releases ?? []).map((x) => x['release-group']).filter((g): g is { id: string; 'primary-type'?: string } => Boolean(g?.id));
      rgs.sort((a, b) => Number(a['primary-type'] === undefined) - Number(b['primary-type'] === undefined));
      for (const g of rgs) if (!ids.includes(g.id)) ids.push(g.id);
    }
    return ids;
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { Accept: 'application/json' };
    if (this.o.userAgent) h['User-Agent'] = this.o.userAgent;
    return h;
  }

  private async mbGet<T>(entity: string, query: string): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const wait = this.nextAt - this.now();
      if (wait > 0) await this.sleep(wait);
      this.nextAt = this.now() + this.interval;
      let res: Response;
      try {
        res = await this.fetch(`${this.mb}/${entity}/?query=${encodeURIComponent(query)}&fmt=json&limit=5`, { headers: this.headers() });
      } catch (e) {
        throw new CoverArtError(`MusicBrainz unreachable: ${(e as Error).message}`);
      }
      if ((res.status === 503 || res.status === 429) && attempt < 2) { await this.sleep(2000 * (attempt + 1)); continue; }
      if (!res.ok) throw new CoverArtError(`MusicBrainz error ${res.status}`);
      return (await res.json()) as T;
    }
  }

  private async cover(releaseGroupId: string): Promise<ArtImage | null> {
    let res: Response;
    try {
      res = await this.fetch(`${this.caa}/release-group/${encodeURIComponent(releaseGroupId)}/front-500`, { redirect: 'follow' });
    } catch (e) {
      throw new CoverArtError(`Cover Art Archive unreachable: ${(e as Error).message}`);
    }
    if (res.status === 404) return null;
    if (!res.ok) throw new CoverArtError(`Cover Art Archive error ${res.status}`);
    const mime = (res.headers.get('content-type') ?? 'image/jpeg').split(';')[0].trim();
    if (!mime.startsWith('image/')) return null;
    const data = new Uint8Array(await res.arrayBuffer());
    return data.length ? { data, mime } : null;
  }
}

/** Where a backend keeps lookups, images and which songs use them. */
export interface ArtStore {
  getLookup(key: string): ArtLookup | null | Promise<ArtLookup | null>;
  putLookup(l: ArtLookup): void | Promise<void>;
  /** Store image bytes; returns their content hash. */
  saveImage(img: ArtImage): Promise<string>;
  /** Point these songs at a stored image. */
  assign(trackIds: string[], hash: string): void | Promise<void>;
}

export interface ArtRunResult { searched: number; found: number; notFound: number; reused: number; error: string | null }

/**
 * Give every song without artwork a cover where one can be found. Albums searched before reuse
 * their remembered result (new songs of a known album get its cover without a network call).
 * Stops at the first network error (e.g. offline) so it can simply run again after the next scan.
 */
export async function fetchMissingArt(
  tracks: Track[], store: ArtStore, client: CoverArtClient,
  opts: { now?: () => number; shouldStop?: () => boolean; maxSearches?: number } = {},
): Promise<ArtRunResult> {
  const now = opts.now ?? Date.now;
  const res: ArtRunResult = { searched: 0, found: 0, notFound: 0, reused: 0, error: null };
  for (const t of planArtTargets(tracks)) {
    if (opts.shouldStop?.()) break;
    const known = await store.getLookup(t.key);
    if (!needsLookup(known, now())) {
      if (known?.status === 'found' && known.hash) { await store.assign(t.trackIds, known.hash); res.reused++; }
      continue;
    }
    if (opts.maxSearches !== undefined && res.searched >= opts.maxSearches) break;
    res.searched++;
    let img: ArtImage | null;
    try {
      img = await client.find(t);
    } catch (e) {
      res.error = (e as Error).message;
      break;
    }
    const checkedAt = new Date(now()).toISOString();
    if (img) {
      const hash = await store.saveImage(img);
      await store.putLookup({ key: t.key, status: 'found', hash, checkedAt });
      await store.assign(t.trackIds, hash);
      res.found++;
    } else {
      await store.putLookup({ key: t.key, status: 'none', hash: null, checkedAt });
      res.notFound++;
    }
  }
  return res;
}

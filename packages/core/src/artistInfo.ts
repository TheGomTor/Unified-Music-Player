import { normalizeText } from './catalog';
import { luceneQuote } from './art';

/** One release group on an artist's discography. */
export interface DiscographyItem {
  id: string;
  title: string;
  /** Album, EP or Single (MusicBrainz primary type). */
  type: 'Album' | 'EP' | 'Single';
  year: number | null;
}

export interface ArtistMember { name: string; begin: string | null; end: string | null; ended: boolean }

/** What an artist page shows about an artist: from MusicBrainz, with the first paragraph of English Wikipedia. */
export interface ArtistInfo {
  name: string;
  mbid: string;
  /** Person, Group, Orchestra, Choir, Character or Other. */
  kind: string | null;
  /** Country or area name (e.g. "United Kingdom", "Johannesburg"). */
  area: string | null;
  /** Born / formed and died / split, as MusicBrainz gives them ("1970", "1970-05-12"). */
  begin: string | null;
  end: string | null;
  ended: boolean;
  genres: string[];
  members: ArtistMember[];
  bio: { title: string; text: string; url: string; image: string | null } | null;
  discography: DiscographyItem[];
  musicBrainzUrl: string;
}

export type ArtistInfoStatus = 'found' | 'none' | 'off' | 'error';
export type ArtistInfoAnswer = LookupAnswer<ArtistInfo>;

/** A stored lookup: found ones are refreshed after 30 days, "not found" is tried again after 30 days. */
export type ArtistInfoRecord = LookupRecord<ArtistInfo>;
export const ARTIST_INFO_REFRESH_MS = 30 * 24 * 3600 * 1000;
export const artistInfoStale = (r: { at: number } | null | undefined, now: number) => !r || now - r.at > ARTIST_INFO_REFRESH_MS;

/** The key a lookup is kept under: the name without case, accents or punctuation. */
export function artistInfoKey(name: string): string {
  return normalizeText(name).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

const plain = (s: string) => artistInfoKey(s).replace(/^the /, '');

export class ArtistInfoError extends Error {}

export interface ArtistInfoClientOptions {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  musicBrainzUrl?: string;
  wikipediaUrl?: string;
  wikidataUrl?: string;
  /** Sent where the platform allows it; MusicBrainz asks clients to identify themselves. */
  userAgent?: string;
  /** Minimum gap between MusicBrainz requests (their limit is 1 per second). */
  minIntervalMs?: number;
  /** Release groups read at most (pages of 100). */
  maxReleaseGroups?: number;
}

interface MbArtist {
  id: string; name?: string; score?: number; type?: string; country?: string;
  area?: { name?: string }; 'begin-area'?: { name?: string };
  'life-span'?: { begin?: string; end?: string; ended?: boolean };
  aliases?: { name?: string }[];
  genres?: { name?: string; count?: number }[];
  relations?: { type?: string; direction?: string; url?: { resource?: string }; artist?: { name?: string };
    begin?: string | null; end?: string | null; ended?: boolean }[];
}

interface MbReleaseGroup { id: string; title?: string; 'primary-type'?: string; 'secondary-types'?: string[]; 'first-release-date'?: string }

const PRIMARY: Record<string, DiscographyItem['type']> = { album: 'Album', ep: 'EP', single: 'Single' };

/**
 * Finds an artist on MusicBrainz (the closest name with a score of 90+, an exact name or alias first), then reads its
 * facts, members, genres and albums/EPs/singles (studio releases only: compilations, live albums, remixes and demos are
 * left out), and the first paragraph and photo of its English Wikipedia article (through MusicBrainz's Wikipedia or
 * Wikidata link, so it's the right person). Throws ArtistInfoError on network or server trouble; null = not found.
 */
export class ArtistInfoClient {
  private readonly fetch: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly mb: string;
  private readonly wiki: string;
  private readonly wikidata: string;
  private readonly interval: number;
  private nextAt = 0;

  constructor(private o: ArtistInfoClientOptions = {}) {
    this.fetch = o.fetch ?? ((...a) => globalThis.fetch(...a));
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = o.now ?? Date.now;
    this.mb = (o.musicBrainzUrl ?? 'https://musicbrainz.org/ws/2').replace(/\/$/, '');
    this.wiki = (o.wikipediaUrl ?? 'https://en.wikipedia.org').replace(/\/$/, '');
    this.wikidata = (o.wikidataUrl ?? 'https://www.wikidata.org').replace(/\/$/, '');
    this.interval = o.minIntervalMs ?? 1100;
  }

  async find(name: string): Promise<ArtistInfo | null> {
    const q = name.trim();
    if (!q) return null;
    const found = await this.mbGet<{ artists?: MbArtist[] }>(`artist/?query=${encodeURIComponent(`artist:${luceneQuote(q)}`)}&limit=5`);
    const pick = pickArtist(found.artists ?? [], q);
    if (!pick) return null;
    const a = await this.mbGet<MbArtist>(`artist/${encodeURIComponent(pick.id)}?inc=url-rels+genres+artist-rels`);
    const discography = await this.releaseGroups(pick.id);
    const bio = await this.wikipedia(a).catch(() => null); // the facts still show without Wikipedia
    const life = a['life-span'] ?? {};
    const members: ArtistMember[] = [];
    for (const r of a.relations ?? []) {
      if (r.type !== 'member of band' || r.direction !== 'backward' || !r.artist?.name) continue;
      if (members.some((m) => m.name === r.artist!.name)) continue;
      members.push({ name: r.artist.name, begin: r.begin ?? null, end: r.end ?? null, ended: r.ended === true });
    }
    members.sort((x, y) => Number(x.ended) - Number(y.ended) || (x.begin ?? '9999').localeCompare(y.begin ?? '9999'));
    const genres = [...(a.genres ?? [])].filter((g) => g.name).sort((x, y) => (y.count ?? 0) - (x.count ?? 0)).slice(0, 5).map((g) => g.name!);
    return {
      name: a.name ?? pick.name ?? q, mbid: a.id, kind: a.type ?? null,
      area: a.area?.name ?? a['begin-area']?.name ?? null,
      begin: life.begin ?? null, end: life.end ?? null, ended: life.ended === true,
      genres, members, bio, discography,
      musicBrainzUrl: `https://musicbrainz.org/artist/${a.id}`,
    };
  }

  private async releaseGroups(id: string): Promise<DiscographyItem[]> {
    const max = this.o.maxReleaseGroups ?? 300;
    const out: DiscographyItem[] = [];
    for (let offset = 0; offset < max; offset += 100) {
      const r = await this.mbGet<{ 'release-groups'?: MbReleaseGroup[]; 'release-group-count'?: number }>(
        `release-group?artist=${encodeURIComponent(id)}&type=album|ep|single&limit=100&offset=${offset}`);
      const page = r['release-groups'] ?? [];
      for (const g of page) {
        const type = PRIMARY[(g['primary-type'] ?? '').toLowerCase()];
        if (!type || !g.title || (g['secondary-types'] ?? []).length) continue;
        const y = /^(\d{4})/.exec(g['first-release-date'] ?? '');
        out.push({ id: g.id, title: g.title, type, year: y ? Number(y[1]) : null });
      }
      if (page.length < 100 || offset + 100 >= (r['release-group-count'] ?? 0)) break;
    }
    // Newest first; undated ones last.
    return out.sort((a, b) => (b.year ?? -1) - (a.year ?? -1) || a.title.localeCompare(b.title));
  }

  private async wikipedia(a: MbArtist): Promise<ArtistInfo['bio']> {
    const urls = (a.relations ?? []).map((r) => r.url?.resource ?? '').filter(Boolean);
    let title: string | null = null;
    const enwiki = urls.map((u) => /^https?:\/\/en\.wikipedia\.org\/wiki\/(.+)$/.exec(u)).find(Boolean);
    if (enwiki) title = decodeURIComponent(enwiki[1]);
    if (!title) {
      const q = urls.map((u) => /wikidata\.org\/wiki\/(Q\d+)$/.exec(u)).find(Boolean)?.[1];
      if (!q) return null;
      const res = await this.get(`${this.wikidata}/wiki/Special:EntityData/${q}.json`);
      if (!res.ok) return null;
      const j = await res.json() as { entities?: Record<string, { sitelinks?: { enwiki?: { title?: string } } }> };
      title = j.entities?.[q]?.sitelinks?.enwiki?.title ?? null;
      if (!title) return null;
    }
    const res = await this.get(`${this.wiki}/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`);
    if (!res.ok) return null;
    const s = await res.json() as { type?: string; title?: string; extract?: string; thumbnail?: { source?: string };
      originalimage?: { source?: string }; content_urls?: { desktop?: { page?: string } } };
    if (s.type === 'disambiguation' || !s.extract?.trim()) return null;
    return {
      title: s.title ?? title,
      text: s.extract.trim(),
      url: s.content_urls?.desktop?.page ?? `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`,
      image: s.thumbnail?.source ?? s.originalimage?.source ?? null,
    };
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { Accept: 'application/json' };
    if (this.o.userAgent) h['User-Agent'] = this.o.userAgent;
    return h;
  }

  private async get(url: string): Promise<Response> {
    try { return await this.fetch(url, { headers: this.headers() }); }
    catch (e) { throw new ArtistInfoError(`Couldn't reach ${new URL(url).host}: ${(e as Error).message}`); }
  }

  private async mbGet<T>(path: string): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const wait = this.nextAt - this.now();
      if (wait > 0) await this.sleep(wait);
      this.nextAt = this.now() + this.interval;
      const res = await this.get(`${this.mb}/${path}${path.includes('?') ? '&' : '?'}fmt=json`);
      if ((res.status === 503 || res.status === 429) && attempt < 2) { await this.sleep(2000 * (attempt + 1)); continue; }
      if (!res.ok) throw new ArtistInfoError(`MusicBrainz error ${res.status}`);
      return (await res.json()) as T;
    }
  }
}

/** The search result that is this artist: an exact name (or alias) with a score of 90+, else a perfect score whose name matches loosely. */
export function pickArtist(list: MbArtist[], name: string): MbArtist | null {
  const want = plain(name);
  const exact = list.filter((a) => (a.score ?? 0) >= 90
    && (plain(a.name ?? '') === want || (a.aliases ?? []).some((x) => plain(x.name ?? '') === want)));
  if (exact.length) return exact.sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0];
  return null;
}

/** Whether a discography title is one of these library album names (case, accents, punctuation and "(Deluxe…)" aside). */
export function ownsRelease(title: string, libraryAlbums: string[]): boolean {
  const n = (s: string) => plain(s.replace(/\s*[([](deluxe|expanded|remaster(ed)?|anniversary|special|bonus)[^)\]]*[)\]]/gi, ''));
  const t = n(title);
  return Boolean(t) && libraryAlbums.some((a) => n(a) === t);
}

/** "1970–1991", "1985–present", "born 1962" … for the facts line; null when unknown. */
export function activeYears(info: Pick<ArtistInfo, 'begin' | 'end' | 'ended' | 'kind'>): string | null {
  const y = (s: string | null) => (s ? s.slice(0, 4) : null);
  const b = y(info.begin), e = y(info.end);
  if (!b) return null;
  if (info.kind === 'Person') return e ? `${b}–${e}` : `born ${b}`;
  return e ? `${b}–${e}` : info.ended ? `${b}–?` : `${b}–present`;
}

export type ArtistInfoStore = LookupStore<ArtistInfo>;

/** A looked-up answer about an artist (artist info, similar music) as it is stored and handed out. */
export interface LookupRecord<T> { at: number; status: 'found' | 'none'; info: T | null }
export interface LookupAnswer<T> { status: ArtistInfoStatus; info: T | null; error?: string }
export interface LookupStore<T> {
  get(key: string): Promise<LookupRecord<T> | null | undefined>;
  set(key: string, record: LookupRecord<T>): Promise<void>;
}

/**
 * Something looked up about an artist by name, with a cache, shared by the phone and the server: a stored answer younger
 * than 30 days is used as is; otherwise it's looked up (when `blocked()` gives no reason not to), and a failed lookup
 * falls back to an older answer. One lookup per artist at a time.
 */
export class CachedArtistLookup<T> {
  private pending = new Map<string, Promise<LookupAnswer<T>>>();
  constructor(private deps: {
    client: { find(name: string): Promise<T | null> };
    store: LookupStore<T>;
    now?: () => number;
    /** A reason not to look anything up right now (switched off, Wi-Fi only…); null = go ahead. */
    blocked?: () => string | null;
  }) {}

  get(name: string): Promise<LookupAnswer<T>> {
    const key = artistInfoKey(name);
    if (!key) return Promise.resolve({ status: 'none', info: null });
    const running = this.pending.get(key);
    if (running) return running;
    const p = this.lookup(name, key).finally(() => this.pending.delete(key));
    this.pending.set(key, p);
    return p;
  }

  private async lookup(name: string, key: string): Promise<LookupAnswer<T>> {
    const now = (this.deps.now ?? Date.now)();
    const hit = await this.deps.store.get(key);
    if (hit && !artistInfoStale(hit, now)) return { status: hit.status, info: hit.info };
    const old = (): LookupAnswer<T> | null => (hit?.info ? { status: 'found', info: hit.info } : null);
    const why = this.deps.blocked?.();
    if (why) return old() ?? { status: 'off', info: null, error: why };
    try {
      const info = await this.deps.client.find(name);
      await this.deps.store.set(key, { at: now, status: info ? 'found' : 'none', info });
      return { status: info ? 'found' : 'none', info };
    } catch (e) {
      return old() ?? { status: 'error', info: null, error: e instanceof Error ? e.message : String(e) };
    }
  }
}

/** Artist pages' bio, facts and discography with the 30-day cache. */
export class ArtistInfoService extends CachedArtistLookup<ArtistInfo> {}

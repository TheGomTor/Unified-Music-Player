import type { Track, SourceKind } from './track';
import { normalizeText, searchTerms, type SourceFilter } from './catalog';

/**
 * Album and artist browsing, computed from tracks by one pure function that both the
 * server (from SQLite rows) and the phone app (from CatalogStore) use, so they always agree.
 */
export interface AlbumSummary {
  /** Stable key: normalized album artist + album. */
  key: string;
  album: string;
  /** Album artist when tagged, otherwise the track artist. */
  artist: string;
  year: number | null;
  trackCount: number;
  durationSec: number;
  /** Newest time a track of this album entered the library (ISO), if known. */
  addedAt: string | null;
  kinds: SourceKind[];
  /** Representative track, for cover art (prefers one with artwork). */
  cover: Track;
}

export interface ArtistSummary {
  key: string;
  name: string;
  albumCount: number;
  trackCount: number;
  cover: Track;
}

export interface AlbumQuery {
  q?: string; artist?: string; source?: SourceFilter; sort?: 'name' | 'recent'; limit?: number; offset?: number;
  /** Only songs with this genre (any part of the tag). */
  genre?: string;
  /** Only albums from these years (the album's year), inclusive. */
  yearFrom?: number; yearTo?: number;
}
export interface ArtistQuery { q?: string; source?: SourceFilter; limit?: number; offset?: number }
export interface AlbumPage { albums: AlbumSummary[]; total: number }
export interface ArtistPage { artists: ArtistSummary[]; total: number }

export type BrowseTrack = Track & { addedAt?: string | null };

export const albumArtistOf = (t: Pick<Track, 'artist' | 'albumArtist'>) => (t.albumArtist && t.albumArtist.trim()) || t.artist;
export const artistKey = (name: string) => normalizeText(name.trim());
export const albumKey = (artist: string, album: string) => `${artistKey(artist)}\u0000${normalizeText(album.trim())}`;

// ---------- several artists on one song ----------

const FEAT_RE = /\s*[([]?\s*\b(?:feat\.?|ft\.|ft\b|featuring)\s+/i;
const clean = (x: string) => x.replace(/^[\s([]+|[\s)\]]+$/g, '').trim();

/** "A feat. B" → ["A", "B"]; also splits on ";" (no other separators: see splitArtists). */
function featParts(name: string): string[] {
  return name.split(FEAT_RE).flatMap((p) => p.split(/\s*;\s*/)).map(clean).filter(Boolean);
}

/**
 * Names that appear on their own somewhere in the library (a whole artist tag, or an album artist),
 * so "A & B" can be split when both A and B are known artists.
 */
export function knownArtists(tracks: readonly Pick<Track, 'artist' | 'albumArtist'>[]): Set<string> {
  const known = new Set<string>();
  for (const t of tracks) {
    if (t.albumArtist?.trim()) known.add(artistKey(t.albumArtist));
    for (const p of featParts(t.artist)) known.add(artistKey(p));
  }
  return known;
}

/**
 * The artists of one song: splits "feat.", "ft.", "featuring" and ";" always; " / " (with spaces) always;
 * "&", "," and "/" only when the tag has ";" or every part is a known artist, so "Simon & Garfunkel"
 * and "AC/DC" stay one artist. Duplicates (case/accent-insensitive) are dropped; the first is the main artist.
 */
export function splitArtists(name: string, known?: ReadonlySet<string>): string[] {
  const semi = name.includes(';');
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (n: string) => { const k = artistKey(n); if (n && !seen.has(k)) { seen.add(k); out.push(n); } };
  for (const part of featParts(name)) {
    for (const spaced of part.split(/\s+\/\s+/).map(clean).filter(Boolean)) {
      const subs = spaced.split(/\s*(?:,|&|\/)\s*/).map(clean).filter(Boolean);
      const split = subs.length > 1 && (semi || (known !== undefined && subs.every((x) => known.has(artistKey(x)))));
      if (split) subs.forEach(add); else add(spaced);
    }
  }
  return out.length ? out : [name.trim()];
}

/**
 * Every artist a song counts under: its album artist (when tagged) and each artist of its artist tag,
 * so "A feat. B" with no album artist counts under A and B, not "A feat. B".
 */
export function artistsOf(t: Pick<Track, 'artist' | 'albumArtist'>, known?: ReadonlySet<string>): string[] {
  const names = [...(t.albumArtist?.trim() ? [t.albumArtist.trim()] : []), ...splitArtists(t.artist, known)];
  const seen = new Set<string>();
  return names.filter((n) => { const k = artistKey(n); if (!n.trim() || seen.has(k)) return false; seen.add(k); return true; });
}

/** The artist page a song leads to: its album artist when tagged, else the first artist of its artist tag. */
export const mainArtistOf = (t: Pick<Track, 'artist' | 'albumArtist'>) => t.albumArtist?.trim() || splitArtists(t.artist)[0];

/** The genres of a song: every part of its genre tag ("Rock; Pop" → Rock, Pop). */
export function genresOf(t: Pick<Track, 'genre'>): string[] {
  const seen = new Set<string>();
  return (t.genre ?? '').split(/[;,/|]/).map((g) => g.trim()).filter((g) => {
    const k = normalizeText(g);
    if (!g || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
export const genreKey = (g: string) => normalizeText(g.trim());

const cmp = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
const byTrackOrder = (a: Track, b: Track) => (a.discNo ?? 1) - (b.discNo ?? 1) || (a.trackNo ?? 0) - (b.trackNo ?? 0) || cmp(a.title, b.title);
const page = <T>(items: T[], limit = 100, offset = 0) => items.slice(Math.max(offset, 0), Math.max(offset, 0) + Math.min(Math.max(limit, 1), 1000));

/** Every search word must prefix-match a word of one of the given fields. */
function matches(q: string | undefined, ...fields: string[]): boolean {
  const terms = q ? searchTerms(q) : [];
  if (!terms.length) return !(q && q.trim());
  const words = fields.flatMap((f) => searchTerms(f));
  return terms.every((t) => words.some((w) => w.startsWith(t)));
}

/** The cover is a plain Track (no addedAt). */
const plain = ({ addedAt: _a, ...t }: BrowseTrack): Track => t;

const inSource = (t: Track, s?: SourceFilter) => !s || s === 'all' || t.kind === s;

/** Sort an album's tracks in disc/track order (for album pages). */
export function sortAlbumTracks<T extends Track>(tracks: T[]): T[] { return tracks.slice().sort(byTrackOrder); }

export function summarizeAlbums(tracks: BrowseTrack[], q: AlbumQuery = {}): AlbumPage {
  const groups = new Map<string, BrowseTrack[]>();
  const wantArtist = q.artist ? artistKey(q.artist) : null;
  const wantGenre = q.genre ? genreKey(q.genre) : null;
  const known = wantArtist ? knownArtists(tracks) : undefined;
  for (const t of tracks) {
    if (!inSource(t, q.source)) continue;
    const artist = albumArtistOf(t);
    if (wantArtist && artistKey(t.artist) !== wantArtist && !artistsOf(t, known).some((n) => artistKey(n) === wantArtist)) continue;
    if (wantGenre && !genresOf(t).some((g) => genreKey(g) === wantGenre)) continue;
    const k = albumKey(artist, t.album);
    const g = groups.get(k);
    if (g) g.push(t); else groups.set(k, [t]);
  }
  let albums: AlbumSummary[] = [];
  for (const [key, list] of groups) {
    list.sort(byTrackOrder);
    const first = list[0];
    const artist = albumArtistOf(first);
    if (!matches(q.q, first.album, artist)) continue;
    let duration = 0, year: number | null = null, added: string | null = null;
    const kinds = new Set<SourceKind>();
    for (const t of list) {
      duration += t.durationSec ?? 0;
      if (t.year && (year === null || t.year > year)) year = t.year;
      if (t.addedAt && (added === null || t.addedAt > added)) added = t.addedAt;
      kinds.add(t.kind);
    }
    if (q.yearFrom !== undefined && (year === null || year < q.yearFrom)) continue;
    if (q.yearTo !== undefined && (year === null || year > q.yearTo)) continue;
    albums.push({
      key, album: first.album, artist, year, trackCount: list.length, durationSec: Math.round(duration), addedAt: added,
      kinds: [...kinds].sort(), cover: plain(list.find((t) => t.hasArtwork) ?? first),
    });
  }
  if (q.sort === 'recent') albums.sort((a, b) => (b.addedAt ?? '').localeCompare(a.addedAt ?? '') || cmp(a.album, b.album));
  else if (wantArtist) albums.sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || cmp(a.album, b.album));
  else albums.sort((a, b) => cmp(a.album, b.album) || cmp(a.artist, b.artist));
  const total = albums.length;
  albums = page(albums, q.limit, q.offset);
  return { albums, total };
}

export function summarizeArtists(tracks: BrowseTrack[], q: ArtistQuery = {}): ArtistPage {
  const groups = new Map<string, { name: string; albums: Set<string>; tracks: BrowseTrack[] }>();
  const known = knownArtists(tracks);
  for (const t of tracks) {
    if (!inSource(t, q.source)) continue;
    for (const name of artistsOf(t, known)) {
      const k = artistKey(name);
      const g = groups.get(k) ?? { name, albums: new Set<string>(), tracks: [] };
      g.albums.add(normalizeText(t.album.trim()));
      g.tracks.push(t);
      groups.set(k, g);
    }
  }
  let artists: ArtistSummary[] = [];
  for (const [key, g] of groups) {
    if (!matches(q.q, g.name)) continue;
    g.tracks.sort((a, b) => cmp(a.album, b.album) || byTrackOrder(a, b));
    artists.push({ key, name: g.name, albumCount: g.albums.size, trackCount: g.tracks.length, cover: plain(g.tracks.find((t) => t.hasArtwork) ?? g.tracks[0]) });
  }
  artists.sort((a, b) => cmp(a.name.replace(/^the\s+/i, ''), b.name.replace(/^the\s+/i, '')));
  const total = artists.length;
  artists = page(artists, q.limit, q.offset);
  return { artists, total };
}

/**
 * Which albums or artists to act on (e.g. remove from the library): the given keys, or with no keys
 * every one the list shows for this search and source filter.
 */
export interface BrowseSelection { kind: 'albums' | 'artists'; keys?: string[]; q?: string; source?: SourceFilter }

/** The ids of the songs that make up the selected albums/artists, as the Albums/Artists lists group them. */
export function browseTrackIds(tracks: BrowseTrack[], sel: BrowseSelection): string[] {
  const groups = new Map<string, { name: string; tracks: BrowseTrack[] }>();
  const known = sel.kind === 'artists' ? knownArtists(tracks) : undefined;
  for (const t of tracks) {
    if (!inSource(t, sel.source)) continue;
    const names = sel.kind === 'albums' ? [albumArtistOf(t)] : artistsOf(t, known);
    for (const name of names) {
      const k = sel.kind === 'albums' ? albumKey(name, t.album) : artistKey(name);
      const g = groups.get(k);
      if (g) g.tracks.push(t); else groups.set(k, { name, tracks: [t] });
    }
  }
  const wanted = sel.keys ? new Set(sel.keys) : null;
  const ids = new Set<string>();
  for (const [key, g] of groups) {
    if (wanted) { if (!wanted.has(key)) continue; }
    else {
      // Match the way summarizeAlbums/summarizeArtists filter: on the album's first song / the artist's name.
      const first = g.tracks.slice().sort(byTrackOrder)[0];
      const ok = sel.kind === 'albums' ? matches(sel.q, first.album, albumArtistOf(first)) : matches(sel.q, g.name);
      if (!ok) continue;
    }
    for (const t of g.tracks) ids.add(t.id);
  }
  return [...ids];
}

// ---------- genres, years, songs of an artist / genre / year ----------

export interface GenreSummary { key: string; name: string; trackCount: number; albumCount: number; covers: Track[] }
export interface GenreQuery { q?: string; source?: SourceFilter }
export interface YearSummary { year: number; trackCount: number; albumCount: number; cover: Track }
export interface DecadeSummary { decade: number; trackCount: number; albumCount: number; years: YearSummary[]; covers: Track[] }

/** Up to four covers from different albums (songs with artwork first). */
function coversOf(list: BrowseTrack[]): Track[] {
  const out: Track[] = [];
  const albums = new Set<string>();
  for (const t of [...list.filter((x) => x.hasArtwork), ...list.filter((x) => !x.hasArtwork)]) {
    const k = albumKey(albumArtistOf(t), t.album);
    if (albums.has(k)) continue;
    albums.add(k);
    out.push(plain(t));
    if (out.length === 4) break;
  }
  return out;
}

/** Every genre (each part of each song's genre tag), alphabetical; a song counts under each of its genres. */
export function summarizeGenres(tracks: BrowseTrack[], q: GenreQuery = {}): { genres: GenreSummary[] } {
  const groups = new Map<string, { name: string; tracks: BrowseTrack[] }>();
  for (const t of tracks) {
    if (!inSource(t, q.source)) continue;
    for (const g of genresOf(t)) {
      const k = genreKey(g);
      const e = groups.get(k);
      if (e) e.tracks.push(t); else groups.set(k, { name: g, tracks: [t] });
    }
  }
  const genres: GenreSummary[] = [];
  for (const [key, g] of groups) {
    if (!matches(q.q, g.name)) continue;
    g.tracks.sort((a, b) => cmp(albumArtistOf(a), albumArtistOf(b)) || cmp(a.album, b.album) || byTrackOrder(a, b));
    const albums = new Set(g.tracks.map((t) => albumKey(albumArtistOf(t), t.album)));
    genres.push({ key, name: g.name, trackCount: g.tracks.length, albumCount: albums.size, covers: coversOf(g.tracks) });
  }
  genres.sort((a, b) => cmp(a.name, b.name));
  return { genres };
}

/** Songs with a year, by decade (newest first) and year (newest first). Albums count once, by their own year. */
export function summarizeYears(tracks: BrowseTrack[], q: { source?: SourceFilter } = {}): { decades: DecadeSummary[] } {
  const byYear = new Map<number, BrowseTrack[]>();
  for (const t of tracks) {
    if (!inSource(t, q.source) || !t.year || t.year < 1000 || t.year > 9999) continue;
    const l = byYear.get(t.year);
    if (l) l.push(t); else byYear.set(t.year, [t]);
  }
  const decades = new Map<number, { years: YearSummary[]; tracks: BrowseTrack[] }>();
  for (const [year, list] of byYear) {
    list.sort((a, b) => cmp(albumArtistOf(a), albumArtistOf(b)) || cmp(a.album, b.album) || byTrackOrder(a, b));
    const albums = new Set(list.map((t) => albumKey(albumArtistOf(t), t.album)));
    const y: YearSummary = { year, trackCount: list.length, albumCount: albums.size, cover: plain(list.find((t) => t.hasArtwork) ?? list[0]) };
    const d = Math.floor(year / 10) * 10;
    const e = decades.get(d) ?? { years: [], tracks: [] };
    e.years.push(y);
    e.tracks.push(...list);
    decades.set(d, e);
  }
  return {
    decades: [...decades].sort((a, b) => b[0] - a[0]).map(([decade, e]) => ({
      decade,
      trackCount: e.tracks.length,
      albumCount: new Set(e.tracks.map((t) => albumKey(albumArtistOf(t), t.album))).size,
      years: e.years.sort((a, b) => b.year - a.year),
      covers: coversOf(e.tracks),
    })),
  };
}

/** Which songs a browse page shows: an artist's (incl. songs they're featured on), a genre's, or a range of years. */
export interface SongSelection { artist?: string; genre?: string; yearFrom?: number; yearTo?: number; source?: SourceFilter }

/** Songs for an artist / genre / years page, in artist, album, disc and track order. */
export function browseSongs(tracks: BrowseTrack[], sel: SongSelection): Track[] {
  const wantArtist = sel.artist ? artistKey(sel.artist) : null;
  const wantGenre = sel.genre ? genreKey(sel.genre) : null;
  const known = wantArtist ? knownArtists(tracks) : undefined;
  const out = tracks.filter((t) =>
    inSource(t, sel.source) &&
    (!wantArtist || artistKey(t.artist) === wantArtist || artistsOf(t, known).some((n) => artistKey(n) === wantArtist)) &&
    (!wantGenre || genresOf(t).some((g) => genreKey(g) === wantGenre)) &&
    (sel.yearFrom === undefined || (t.year ?? 0) >= sel.yearFrom) &&
    (sel.yearTo === undefined || (t.year != null && t.year <= sel.yearTo)));
  out.sort((a, b) => (wantArtist ? 0 : cmp(albumArtistOf(a), albumArtistOf(b))) || cmp(a.album, b.album) || byTrackOrder(a, b));
  return out.map(plain);
}

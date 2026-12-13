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

export interface AlbumQuery { q?: string; artist?: string; source?: SourceFilter; sort?: 'name' | 'recent'; limit?: number; offset?: number }
export interface ArtistQuery { q?: string; source?: SourceFilter; limit?: number; offset?: number }
export interface AlbumPage { albums: AlbumSummary[]; total: number }
export interface ArtistPage { artists: ArtistSummary[]; total: number }

export type BrowseTrack = Track & { addedAt?: string | null };

export const albumArtistOf = (t: Pick<Track, 'artist' | 'albumArtist'>) => (t.albumArtist && t.albumArtist.trim()) || t.artist;
export const artistKey = (name: string) => normalizeText(name.trim());
export const albumKey = (artist: string, album: string) => `${artistKey(artist)}\u0000${normalizeText(album.trim())}`;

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
  for (const t of tracks) {
    if (!inSource(t, q.source)) continue;
    const artist = albumArtistOf(t);
    if (wantArtist && artistKey(artist) !== wantArtist && artistKey(t.artist) !== wantArtist) continue;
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
  for (const t of tracks) {
    if (!inSource(t, q.source)) continue;
    const name = albumArtistOf(t);
    const k = artistKey(name);
    const g = groups.get(k) ?? { name, albums: new Set<string>(), tracks: [] };
    g.albums.add(normalizeText(t.album.trim()));
    g.tracks.push(t);
    groups.set(k, g);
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
  const groups = new Map<string, BrowseTrack[]>();
  for (const t of tracks) {
    if (!inSource(t, sel.source)) continue;
    const artist = albumArtistOf(t);
    const k = sel.kind === 'albums' ? albumKey(artist, t.album) : artistKey(artist);
    const g = groups.get(k);
    if (g) g.push(t); else groups.set(k, [t]);
  }
  const wanted = sel.keys ? new Set(sel.keys) : null;
  const ids: string[] = [];
  for (const [key, list] of groups) {
    if (wanted) { if (!wanted.has(key)) continue; }
    else {
      // Match the way summarizeAlbums/summarizeArtists filter: on the album's first song / the artist's name.
      const first = list.slice().sort(byTrackOrder)[0];
      const ok = sel.kind === 'albums' ? matches(sel.q, first.album, albumArtistOf(first)) : matches(sel.q, albumArtistOf(first));
      if (!ok) continue;
    }
    for (const t of list) ids.push(t.id);
  }
  return ids;
}

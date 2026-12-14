import type { Track } from './track';
import { artistsOf, genresOf, mainArtistOf } from './browse';

/**
 * Listening history and stats: one record per counted play (core stats' Last.fm rule), with a snapshot of the
 * song so stats survive the song being removed. Worked out from the app's own history, so no account is needed.
 */
export interface ListenRecord {
  trackId: string;
  /** When the song started, ms since 1970. */
  at: number;
  /** Seconds of listening the play counts for (the song's length, else what was heard). */
  seconds: number;
  title: string;
  artist: string;
  album: string | null;
}

/** What the player knows about a listen: when it started and the song, for songs not in the library. */
export interface ListenInfo {
  startedAt: number;
  title: string;
  artist: string;
  album: string | null;
  durationSec: number | null;
  albumArtist?: string | null;
}

/** Older records are dropped beyond this many (several years of daily listening). */
export const LISTEN_HISTORY_MAX = 50_000;

export type StatsPeriod = 'week' | 'month' | 'year' | 'all';
export const STATS_PERIODS: StatsPeriod[] = ['week', 'month', 'year', 'all'];
export const STATS_PERIOD_LABEL: Record<StatsPeriod, string> = { week: 'Last 7 days', month: 'Last 30 days', year: 'This year', all: 'All time' };

const DAY = 86_400_000;

export function isStatsPeriod(s: unknown): s is StatsPeriod { return typeof s === 'string' && (STATS_PERIODS as string[]).includes(s); }

/** [from, to) in ms for a period ending now (local time for "this year"). */
export function periodRange(period: StatsPeriod, now: number): { from: number; to: number } {
  const to = now + 1;
  if (period === 'week') return { from: now - 7 * DAY, to };
  if (period === 'month') return { from: now - 30 * DAY, to };
  if (period === 'year') return { from: new Date(new Date(now).getFullYear(), 0, 1).getTime(), to };
  return { from: 0, to };
}

export function yearRange(year: number) {
  return { from: new Date(year, 0, 1).getTime(), to: new Date(year + 1, 0, 1).getTime() };
}

/** A clean record from a listen, or null if there's nothing to keep. */
export function makeListenRecord(trackId: string, info: Partial<ListenInfo> | null | undefined, fallback: Partial<Track> | null | undefined, heard?: number): ListenRecord | null {
  const title = (info?.title || fallback?.title || '').trim();
  if (!trackId || !title) return null;
  const at = Number(info?.startedAt);
  const dur = Number(info?.durationSec ?? fallback?.durationSec);
  const seconds = Number.isFinite(dur) && dur > 0 ? dur : Math.max(0, Number(heard) || 0);
  return {
    trackId,
    at: Number.isFinite(at) && at > 0 ? Math.round(at) : Date.now(),
    seconds: Math.round(seconds),
    title,
    artist: (info?.artist || fallback?.artist || '').trim() || 'Unknown artist',
    album: (info?.album ?? fallback?.album ?? null) || null,
  };
}

/** Keeps a list of records valid, oldest first, at most LISTEN_HISTORY_MAX. */
export function cleanListenHistory(data: unknown): ListenRecord[] {
  if (!Array.isArray(data)) return [];
  const out: ListenRecord[] = [];
  for (const r of data) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Partial<ListenRecord>;
    if (typeof o.trackId !== 'string' || typeof o.title !== 'string' || !Number.isFinite(o.at)) continue;
    out.push({ trackId: o.trackId, at: Number(o.at), seconds: Math.max(0, Number(o.seconds) || 0), title: o.title, artist: typeof o.artist === 'string' ? o.artist : '', album: typeof o.album === 'string' && o.album ? o.album : null });
  }
  out.sort((a, b) => a.at - b.at);
  return out.length > LISTEN_HISTORY_MAX ? out.slice(out.length - LISTEN_HISTORY_MAX) : out;
}

export interface TopSong { trackId: string; title: string; artist: string; album: string | null; plays: number; seconds: number; track: Track | null }
export interface TopArtist { name: string; plays: number; seconds: number; track: Track | null }
export interface TopAlbum { album: string; artist: string; plays: number; seconds: number; track: Track | null }
export interface TopGenre { name: string; plays: number; seconds: number }

export interface ListeningStats {
  period: StatsPeriod;
  from: number;
  to: number;
  plays: number;
  seconds: number;
  /** Different songs and artists heard. */
  songs: number;
  artists: number;
  topSongs: TopSong[];
  topArtists: TopArtist[];
  topAlbums: TopAlbum[];
  topGenres: TopGenre[];
  /** Years with any listening, newest first (for the yearly recaps). */
  years: number[];
}

type Lookup = (id: string) => Track | null | undefined;

/** Placeholder artists of untagged files aren't anyone's top artist. */
const known = (name: string) => !/^unknown artist$/i.test(name.trim());
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

interface Tally<T> { key: string; plays: number; seconds: number; first: number; value: T }
function tally<T>(map: Map<string, Tally<T>>, key: string, r: ListenRecord, value: () => T) {
  let t = map.get(key);
  if (!t) { t = { key, plays: 0, seconds: 0, first: r.at, value: value() }; map.set(key, t); }
  t.plays++;
  t.seconds += r.seconds;
  return t;
}
/** Most plays first, then most time, then whoever got there first. */
const ranked = <T>(map: Map<string, Tally<T>>, limit: number) =>
  [...map.values()].sort((a, b) => b.plays - a.plays || b.seconds - a.seconds || a.first - b.first).slice(0, limit);

/** The song as the library has it now, else its snapshot. */
function songOf(r: ListenRecord, lookup: Lookup): Pick<Track, 'artist' | 'albumArtist' | 'album' | 'genre'> & { track: Track | null } {
  const t = lookup(r.trackId) ?? null;
  return t ? { ...t, track: t } : { artist: r.artist, albumArtist: null, album: r.album ?? '', genre: null, track: null };
}

function summarize(records: readonly ListenRecord[], lookup: Lookup, limit: number) {
  const songs = new Map<string, Tally<TopSong>>();
  const artists = new Map<string, Tally<TopArtist>>();
  const albums = new Map<string, Tally<TopAlbum>>();
  const genres = new Map<string, Tally<TopGenre>>();
  let seconds = 0;
  for (const r of records) {
    seconds += r.seconds;
    const s = songOf(r, lookup);
    tally(songs, r.trackId, r, () => ({ trackId: r.trackId, title: r.title, artist: r.artist, album: r.album, plays: 0, seconds: 0, track: s.track }));
    for (const name of artistsOf(s).filter(known)) tally(artists, fold(name), r, () => ({ name, plays: 0, seconds: 0, track: s.track }));
    if (s.album) {
      const artist = mainArtistOf(s);
      tally(albums, `${fold(s.album)}\u0000${fold(artist)}`, r, () => ({ album: s.album!, artist, plays: 0, seconds: 0, track: s.track }));
    }
    for (const g of genresOf(s)) tally(genres, fold(g), r, () => ({ name: g, plays: 0, seconds: 0 }));
  }
  const out = <T extends { plays: number; seconds: number }>(m: Map<string, Tally<T>>, n = limit) =>
    ranked(m, n).map((t) => ({ ...t.value, plays: t.plays, seconds: t.seconds }));
  return { plays: records.length, seconds, songs: songs.size, artists: artists.size, topSongs: out(songs), topArtists: out(artists), topAlbums: out(albums), topGenres: out(genres), artistFirst: artists };
}

const inRange = (records: readonly ListenRecord[], from: number, to: number) => records.filter((r) => r.at >= from && r.at < to);

export function listeningStats(records: readonly ListenRecord[], period: StatsPeriod, lookup: Lookup, now = Date.now(), limit = 10): ListeningStats {
  const { from, to } = periodRange(period, now);
  const { artistFirst: _, ...s } = summarize(inRange(records, from, to), lookup, limit);
  const years = [...new Set(records.map((r) => new Date(r.at).getFullYear()))].sort((a, b) => b - a);
  return { period, from, to, ...s, years };
}

export interface YearRecap {
  year: number;
  plays: number;
  seconds: number;
  songs: number;
  artists: number;
  topSongs: TopSong[];
  topArtists: TopArtist[];
  topAlbums: TopAlbum[];
  topGenre: TopGenre | null;
  /** The day with the most listening (local date YYYY-MM-DD). */
  busiestDay: { date: string; plays: number; seconds: number } | null;
  /**
   * Artists first heard this year (none of their songs played in an earlier year), most played first.
   * null when there's no history from earlier years (then every artist would be "new").
   */
  newArtists: { count: number; top: TopArtist[] } | null;
  /** The month with the most listening, 0–11. */
  topMonth: { month: number; plays: number; seconds: number } | null;
}

const localDate = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** "Your <year> in music": null when nothing was played that year. */
export function yearRecap(records: readonly ListenRecord[], year: number, lookup: Lookup): YearRecap | null {
  const { from, to } = yearRange(year);
  const these = inRange(records, from, to);
  if (!these.length) return null;
  const s = summarize(these, lookup, 5);
  const earlier = new Set<string>();
  const hasEarlier = records.some((r) => r.at < from);
  for (const r of records) if (r.at < from) for (const n of artistsOf(songOf(r, lookup)).filter(known)) earlier.add(fold(n));
  const fresh = [...s.artistFirst.values()].filter((t) => !earlier.has(t.key));
  const days = new Map<string, { plays: number; seconds: number }>();
  const months = new Map<number, { plays: number; seconds: number }>();
  for (const r of these) {
    const d = localDate(r.at);
    const dv = days.get(d) ?? { plays: 0, seconds: 0 }; dv.plays++; dv.seconds += r.seconds; days.set(d, dv);
    const m = new Date(r.at).getMonth();
    const mv = months.get(m) ?? { plays: 0, seconds: 0 }; mv.plays++; mv.seconds += r.seconds; months.set(m, mv);
  }
  const best = <K>(m: Map<K, { plays: number; seconds: number }>) =>
    [...m.entries()].sort((a, b) => b[1].seconds - a[1].seconds || b[1].plays - a[1].plays)[0];
  const day = best(days);
  const month = best(months);
  return {
    year,
    plays: s.plays,
    seconds: s.seconds,
    songs: s.songs,
    artists: s.artists,
    topSongs: s.topSongs,
    topArtists: s.topArtists,
    topAlbums: s.topAlbums,
    topGenre: s.topGenres[0] ?? null,
    busiestDay: day ? { date: day[0], ...day[1] } : null,
    newArtists: hasEarlier ? {
      count: fresh.length,
      top: ranked(new Map(fresh.map((t) => [t.key, t])), 5).map((t) => ({ ...t.value, plays: t.plays, seconds: t.seconds })),
    } : null,
    topMonth: month ? { month: month[0], ...month[1] } : null,
  };
}

/** "3 h 25 min", "42 min", "1,234 h". */
export function formatListeningTime(seconds: number): string {
  const min = Math.round(seconds / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h >= 100) return `${h.toLocaleString('en')} h`;
  return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
}

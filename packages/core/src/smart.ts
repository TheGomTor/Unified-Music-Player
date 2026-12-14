/**
 * Smart playlists: lists that fill themselves from rules (plays, ratings, dates, genre, year, artist,
 * album). Only the rules are stored; the songs are worked out every time from the library and the
 * play counts, the same way on the server and on the phone.
 */
import type { Track } from './track';
import { compareTracks, normalizeText } from './catalog';
import { compareStats, EMPTY_STATS, type TrackStats } from './stats';
import { playlistArt } from './playlist-art';
import type { PlaylistArt } from './playlist-art';

export type SmartField = 'plays' | 'skips' | 'rating' | 'added' | 'lastPlayed' | 'genre' | 'artist' | 'album' | 'year';
/**
 * atLeast/atMost: numbers (plays, skips, rating). within/notWithin: the last `value` days (added,
 * lastPlayed); never: not played yet. is/contains/not: text (genre, artist, album). between: year
 * from `value` to `value2` (either can be left out).
 */
export type SmartOp = 'atLeast' | 'atMost' | 'within' | 'notWithin' | 'never' | 'is' | 'contains' | 'not' | 'between';

export interface SmartRule { field: SmartField; op: SmartOp; value?: number | null; value2?: number | null; text?: string | null }
export type SmartSort = 'default' | 'plays' | 'rating' | 'recent' | 'added' | 'random';
export const SMART_SORTS: SmartSort[] = ['plays', 'rating', 'recent', 'added', 'random', 'default'];

export interface SmartPlaylist {
  id: string;
  name: string;
  /** all: every rule must match; any: at least one. */
  match: 'all' | 'any';
  rules: SmartRule[];
  /** Most songs to show; null = no limit. */
  limit: number | null;
  sort: SmartSort;
  /** Set on the ready-made ones. */
  builtIn?: string;
  createdAt: string;
}
export type SmartPlaylistInput = Omit<SmartPlaylist, 'id' | 'createdAt' | 'builtIn'>;

/** Which operators each field takes, first = default. */
export const SMART_OPS: Record<SmartField, SmartOp[]> = {
  plays: ['atLeast', 'atMost'],
  skips: ['atLeast', 'atMost'],
  rating: ['atLeast', 'atMost'],
  added: ['within', 'notWithin'],
  lastPlayed: ['within', 'notWithin', 'never'],
  genre: ['is', 'contains', 'not'],
  artist: ['contains', 'is', 'not'],
  album: ['contains', 'is', 'not'],
  year: ['between'],
};
const TEXT_FIELDS: SmartField[] = ['genre', 'artist', 'album'];
const DAY_FIELDS: SmartField[] = ['added', 'lastPlayed'];

const BUILT_INS: { key: string; def: SmartPlaylistInput }[] = [
  { key: 'mostPlayed', def: { name: 'Most played', match: 'all', rules: [{ field: 'plays', op: 'atLeast', value: 1 }], limit: 50, sort: 'plays' } },
  { key: 'notLately', def: { name: 'Not heard lately', match: 'all', rules: [{ field: 'plays', op: 'atLeast', value: 1 }, { field: 'lastPlayed', op: 'notWithin', value: 60 }], limit: 50, sort: 'random' } },
  { key: 'recentlyAdded', def: { name: 'Recently added', match: 'all', rules: [{ field: 'added', op: 'within', value: 30 }], limit: 100, sort: 'added' } },
  { key: 'topRated', def: { name: 'Top rated', match: 'all', rules: [{ field: 'rating', op: 'atLeast', value: 4 }], limit: 50, sort: 'rating' } },
];

const num = (v: unknown, lo: number, hi: number): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : null;
};

/** A cleaned rule, or null if it can't be used (unknown field, missing value). */
export function cleanSmartRule(raw: unknown): SmartRule | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const field = r.field as SmartField;
  if (!(field in SMART_OPS)) return null;
  const op = SMART_OPS[field].includes(r.op as SmartOp) ? (r.op as SmartOp) : SMART_OPS[field][0];
  if (TEXT_FIELDS.includes(field)) {
    const text = typeof r.text === 'string' ? r.text.trim().slice(0, 200) : '';
    return text ? { field, op, text } : null;
  }
  if (field === 'year') {
    const value = num(r.value, 0, 9999), value2 = num(r.value2, 0, 9999);
    if (value == null && value2 == null) return null;
    return { field, op, value, value2 };
  }
  if (op === 'never') return { field, op };
  const value = num(r.value, 0, field === 'rating' ? 5 : DAY_FIELDS.includes(field) ? 36500 : 1_000_000);
  return value == null ? null : { field, op, value };
}

/** Cleans what the user (or a stored file) gave; throws if the name is empty. */
export function cleanSmartInput(raw: unknown): SmartPlaylistInput {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const name = typeof r.name === 'string' ? r.name.trim().slice(0, 200) : '';
  if (!name) throw new Error('A smart playlist needs a name');
  const rules = (Array.isArray(r.rules) ? r.rules : []).map(cleanSmartRule).filter((x): x is SmartRule => x !== null).slice(0, 20);
  const limit = r.limit == null || r.limit === '' ? null : num(r.limit, 1, 10_000);
  return {
    name, rules,
    match: r.match === 'any' ? 'any' : 'all',
    limit,
    sort: SMART_SORTS.includes(r.sort as SmartSort) ? (r.sort as SmartSort) : 'default',
  };
}

const DAY = 86_400_000;
const fold = (s: string | null | undefined) => normalizeText(s ?? '').trim();
const genres = (g: string | null | undefined) => (g ?? '').split(/[;,/|]/).map(fold).filter(Boolean);

export type SmartTrack = Track & { addedAt?: string | null };

function textMatches(rule: SmartRule, values: string[]): boolean {
  const want = fold(rule.text);
  switch (rule.op) {
    case 'is': return values.some((v) => v === want);
    case 'not': return !values.some((v) => v === want || v.includes(want));
    default: return values.some((v) => v.includes(want));
  }
}

export function ruleMatches(rule: SmartRule, t: SmartTrack, s: TrackStats, now: number): boolean {
  switch (rule.field) {
    case 'plays': case 'skips': case 'rating': {
      const v = rule.field === 'plays' ? s.plays : rule.field === 'skips' ? s.skips : s.rating;
      return rule.op === 'atMost' ? v <= (rule.value ?? 0) : v >= (rule.value ?? 0);
    }
    case 'added': case 'lastPlayed': {
      const at = rule.field === 'added' ? t.addedAt : s.lastPlayed;
      const time = at ? Date.parse(at) : NaN;
      if (rule.op === 'never') return rule.field === 'lastPlayed' ? !s.lastPlayed : false;
      const inside = Number.isFinite(time) && now - time <= (rule.value ?? 0) * DAY;
      // "Not played in the last N days" includes songs that were never played.
      return rule.op === 'notWithin' ? !inside : inside;
    }
    case 'genre': return textMatches(rule, genres(t.genre));
    case 'artist': return textMatches(rule, [fold(t.artist), fold(t.albumArtist)].filter(Boolean));
    case 'album': return textMatches(rule, [fold(t.album)]);
    case 'year': {
      if (!t.year) return false;
      return (rule.value == null || t.year >= rule.value) && (rule.value2 == null || t.year <= rule.value2);
    }
  }
}

/** mulberry32 */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };

/**
 * The songs of a smart playlist. A list without rules holds every song. "random" is shuffled once a
 * day (same order all day, on every screen). Songs that tie keep the library's default order.
 */
export function evaluateSmart(def: Pick<SmartPlaylist, 'id' | 'match' | 'rules' | 'limit' | 'sort'>, tracks: readonly SmartTrack[],
  statsOf: (id: string) => TrackStats | undefined, now = Date.now()): SmartTrack[] {
  const st = (id: string) => statsOf(id) ?? EMPTY_STATS;
  let out = tracks.filter((t) => {
    if (!def.rules.length) return true;
    const s = st(t.id);
    return def.match === 'any' ? def.rules.some((r) => ruleMatches(r, t, s, now)) : def.rules.every((r) => ruleMatches(r, t, s, now));
  });
  out = [...out].sort(compareTracks);
  switch (def.sort) {
    case 'plays': case 'rating': case 'recent':
      out = out.map((t) => ({ t, s: st(t.id) })).sort((a, b) => compareStats(def.sort as 'plays', a.s, b.s)).map((x) => x.t);
      break;
    case 'added':
      out = out.map((t, i) => ({ t, i })).sort((a, b) => (b.t.addedAt ?? '').localeCompare(a.t.addedAt ?? '') || a.i - b.i).map((x) => x.t);
      break;
    case 'random': {
      const r = rng(hash(def.id) ^ Math.floor(now / DAY));
      for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
      break;
    }
  }
  return def.limit ? out.slice(0, def.limit) : out;
}

const OP_TEXT: Record<SmartOp, string> = {
  atLeast: 'at least', atMost: 'at most', within: 'in the last', notWithin: 'not in the last', never: 'never',
  is: 'is', contains: 'contains', not: "isn't", between: 'between',
};
const FIELD_TEXT: Record<SmartField, string> = {
  plays: 'Played', skips: 'Skipped', rating: 'Rating', added: 'Added', lastPlayed: 'Played', genre: 'Genre', artist: 'Artist', album: 'Album', year: 'Year',
};

/** "Played at least 3 times", "Added in the last 30 days", "Genre is Rock", "Year 1990–1999". */
export function describeRule(r: SmartRule): string {
  const f = FIELD_TEXT[r.field];
  switch (r.field) {
    case 'plays': case 'skips': return `${f} ${OP_TEXT[r.op]} ${r.value} time${r.value === 1 ? '' : 's'}`;
    case 'rating': return `${f} ${OP_TEXT[r.op]} ${r.value} star${r.value === 1 ? '' : 's'}`;
    case 'added': case 'lastPlayed':
      return r.op === 'never' ? 'Never played' : `${f} ${OP_TEXT[r.op]} ${r.value} day${r.value === 1 ? '' : 's'}`;
    case 'year':
      return r.value != null && r.value2 != null ? `Year ${r.value}–${r.value2}` : r.value != null ? `Year ${r.value} or later` : `Year ${r.value2} or earlier`;
    default: return `${f} ${OP_TEXT[r.op]} "${r.text}"`;
  }
}

export function describeSmart(def: Pick<SmartPlaylist, 'match' | 'rules'>): string {
  if (!def.rules.length) return 'All songs';
  return def.rules.map(describeRule).join(def.match === 'any' ? ', or ' : ', ');
}

/** The smart playlists of one library; ready-made ones are added the first time (and stay deleted if deleted). */
export class SmartStore {
  private lists: SmartPlaylist[] = [];
  private seeded = false;

  constructor(data?: { lists?: unknown[]; seeded?: boolean } | null) {
    for (const raw of data?.lists ?? []) {
      try {
        const r = raw as Record<string, unknown>;
        if (typeof r.id !== 'string' || !r.id) continue;
        this.lists.push({ ...cleanSmartInput(r), id: r.id, createdAt: typeof r.createdAt === 'string' ? r.createdAt : new Date(0).toISOString(), ...(typeof r.builtIn === 'string' ? { builtIn: r.builtIn } : {}) });
      } catch { /* skip a broken entry */ }
    }
    this.seeded = Boolean(data?.seeded);
  }

  /** Adds the ready-made lists once. Returns true if anything changed. */
  seed(now: string): boolean {
    if (this.seeded) return false;
    this.seeded = true;
    for (const b of BUILT_INS) if (!this.lists.some((l) => l.builtIn === b.key)) this.lists.push({ ...b.def, rules: b.def.rules.map((r) => ({ ...r })), id: `builtin-${b.key}`, builtIn: b.key, createdAt: now });
    return true;
  }

  list(): SmartPlaylist[] { return this.lists.map((l) => ({ ...l, rules: l.rules.map((r) => ({ ...r })) })); }
  get(id: string): SmartPlaylist | null { const l = this.lists.find((x) => x.id === id); return l ? { ...l, rules: l.rules.map((r) => ({ ...r })) } : null; }

  create(input: unknown, id: string, now: string): SmartPlaylist {
    const l: SmartPlaylist = { ...cleanSmartInput(input), id, createdAt: now };
    this.lists.push(l);
    return this.get(id)!;
  }

  update(id: string, input: unknown): SmartPlaylist {
    const i = this.lists.findIndex((x) => x.id === id);
    if (i < 0) throw new Error('Smart playlist not found');
    this.lists[i] = { ...this.lists[i], ...cleanSmartInput(input) };
    return this.get(id)!;
  }

  delete(id: string): boolean {
    const n = this.lists.length;
    this.lists = this.lists.filter((x) => x.id !== id);
    return this.lists.length !== n;
  }

  toJSON() { return { lists: this.lists, seeded: this.seeded }; }
}

/** A smart playlist as listed next to the user's playlists. */
export interface SmartSummary {
  id: string;
  name: string;
  trackCount: number;
  /** describeSmart: the rules in words. */
  description: string;
  art?: PlaylistArt;
  builtIn?: string;
}

/** Summary + songs, worked out by both backends the same way. */
export function smartSummary(def: SmartPlaylist, tracks: readonly SmartTrack[], statsOf: (id: string) => TrackStats | undefined, now = Date.now(),
  hasArt?: (t: Track) => boolean): { summary: SmartSummary; tracks: SmartTrack[] } {
  const songs = evaluateSmart(def, tracks, statsOf, now);
  return {
    tracks: songs,
    summary: { id: def.id, name: def.name, trackCount: songs.length, description: describeSmart(def), art: playlistArt(songs, hasArt), ...(def.builtIn ? { builtIn: def.builtIn } : {}) },
  };
}

/** One smart playlist with its songs right now. */
export interface SmartDetail { playlist: SmartPlaylist; summary: SmartSummary; tracks: Track[] }

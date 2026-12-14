/**
 * Play counts, skips and 1–5 star ratings per song (global id, every source). Pure: the backends
 * persist `toJSON()` (server: track_stats table, phone: IndexedDB `stats.v1`).
 */
export interface TrackStats {
  plays: number;
  skips: number;
  /** ISO time of the last counted play, or null. */
  lastPlayed: string | null;
  /** 1–5 stars, 0 = not rated. */
  rating: number;
}

export const EMPTY_STATS: TrackStats = Object.freeze({ plays: 0, skips: 0, lastPlayed: null, rating: 0 }) as TrackStats;

/** Songs this short are never counted (Last.fm's rule). */
export const MIN_COUNTED_SECONDS = 30;
/** A play counts after half the song or 4 minutes, whichever comes first. */
export const PLAY_THRESHOLD_CAP = 240;

export type ListenOutcome = 'play' | 'skip';

/** Seconds of actual listening after which a song counts as played (null: never, it's too short). */
export function playThreshold(duration: number | null | undefined): number | null {
  if (duration == null || !Number.isFinite(duration) || duration <= 0) return PLAY_THRESHOLD_CAP;
  if (duration <= MIN_COUNTED_SECONDS) return null;
  return Math.min(duration / 2, PLAY_THRESHOLD_CAP);
}

/**
 * What one listen counts as, when the player leaves a song (Last.fm's rule).
 * - `listened`: seconds actually heard (seeking doesn't add to it).
 * - `movedOn`: the user went to another song (next, previous, tapped a song); false when it ended
 *   by itself, failed or playback stopped.
 * Played once the threshold is reached; skipped if the user moved on before that; otherwise nothing.
 */
export function listenOutcome(listened: number, duration: number | null | undefined, movedOn: boolean): ListenOutcome | null {
  const threshold = playThreshold(duration);
  if (threshold == null) return null;
  if (listened >= threshold) return 'play';
  return movedOn ? 'skip' : null;
}

export function cleanRating(r: unknown): number {
  const n = Math.round(Number(r));
  return Number.isFinite(n) ? Math.min(5, Math.max(0, n)) : 0;
}

function cleanStats(s: unknown): TrackStats | null {
  if (!s || typeof s !== 'object') return null;
  const o = s as Partial<TrackStats>;
  const count = (v: unknown) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 ? n : 0; };
  const out: TrackStats = {
    plays: count(o.plays),
    skips: count(o.skips),
    lastPlayed: typeof o.lastPlayed === 'string' && o.lastPlayed ? o.lastPlayed : null,
    rating: cleanRating(o.rating),
  };
  return isEmpty(out) ? null : out;
}

function isEmpty(s: TrackStats) { return !s.plays && !s.skips && !s.rating && !s.lastPlayed; }

export class StatsStore {
  private map = new Map<string, TrackStats>();

  constructor(data?: [string, TrackStats][] | null) {
    for (const [id, s] of data ?? []) {
      const c = typeof id === 'string' && id ? cleanStats(s) : null;
      if (c) this.map.set(id, c);
    }
  }

  get(id: string): TrackStats { return this.map.get(id) ?? { ...EMPTY_STATS }; }

  /** Stats of the given songs; songs with none are left out. */
  many(ids: Iterable<string>): Record<string, TrackStats> {
    const out: Record<string, TrackStats> = {};
    for (const id of ids) { const s = this.map.get(id); if (s) out[id] = { ...s }; }
    return out;
  }

  record(id: string, outcome: ListenOutcome, at: string): TrackStats {
    const s = this.get(id);
    if (outcome === 'play') { s.plays += 1; s.lastPlayed = at; } else s.skips += 1;
    this.map.set(id, s);
    return { ...s };
  }

  setRating(id: string, rating: unknown): TrackStats {
    const s = this.get(id);
    s.rating = cleanRating(rating);
    if (isEmpty(s)) this.map.delete(id); else this.map.set(id, s);
    return { ...s };
  }

  /** Sets a song's stats as given (restoring a backup). */
  put(id: string, stats: TrackStats) {
    const c = cleanStats(stats);
    if (c && !isEmpty(c)) this.map.set(id, c); else this.map.delete(id);
  }

  forget(ids: Iterable<string>): number {
    let n = 0;
    for (const id of ids) if (this.map.delete(id)) n++;
    return n;
  }

  toJSON(): [string, TrackStats][] { return [...this.map]; }
}

/** How Library › Songs can be sorted. `default` = artist, album, disc, track. */
export type TrackSort = 'default' | 'plays' | 'rating' | 'recent';
export const TRACK_SORTS: TrackSort[] = ['default', 'plays', 'rating', 'recent'];

export function cleanTrackSort(s: unknown): TrackSort {
  return TRACK_SORTS.includes(s as TrackSort) ? (s as TrackSort) : 'default';
}

/**
 * Order for a stats sort, highest first: most played (ties: most recent), highest rated (ties:
 * most played), recently played. Songs that tie keep their default order (stable sort).
 */
export function compareStats(sort: TrackSort, a: TrackStats, b: TrackStats): number {
  const recent = (b.lastPlayed ?? '').localeCompare(a.lastPlayed ?? '');
  switch (sort) {
    case 'plays': return b.plays - a.plays || recent;
    case 'rating': return b.rating - a.rating || b.plays - a.plays;
    case 'recent': return recent;
    default: return 0;
  }
}

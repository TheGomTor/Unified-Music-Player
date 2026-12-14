import type { Track } from './track';
import { normalizeText } from './catalog';
import { EMPTY_STATS, type TrackStats } from './stats';
import { mulberry32 } from './random';
import { artistsOf } from './browse';

/**
 * Endless radio from the user's own library: when the queue is about to run out, more songs like the
 * last ones are added. "Like" = same artist, then same genre and a similar year; liked, highly rated and
 * often played songs are preferred, and songs the user usually skips are left out. Pure, so the phone
 * and the server pick the same way.
 */
export interface RadioInput {
  /** The songs to continue from, oldest first (the current song last). */
  seeds: readonly Track[];
  /** Every song radio may pick. */
  candidates: readonly Track[];
  /** Song ids not to pick (already in the queue). */
  exclude: ReadonlySet<string>;
  stats: (id: string) => TrackStats | undefined;
  liked: ReadonlySet<string>;
  count: number;
  /** Seed for the random choice (tests pass a fixed one). */
  seed?: number;
}

export const RADIO_BATCH = 10;
/** At most this many songs by one artist in a batch, so a batch isn't a single artist. */
const PER_ARTIST = 3;

const artistKey = (t: Track) => normalizeText(t.albumArtist || t.artist || '');
const genreKey = (t: Track) => normalizeText(t.genre?.split(/[;,/|]/)[0]?.trim() ?? '');

/** A song the user usually skips: at least 3 skips and more skips than plays. */
export function oftenSkipped(s: TrackStats | undefined): boolean {
  return Boolean(s && s.skips >= 3 && s.skips > s.plays);
}

/** How much the user likes a song, from likes, stars and plays (0 for an unknown song). */
export function favouriteScore(id: string, s: TrackStats | undefined, liked: ReadonlySet<string>): number {
  const st = s ?? EMPTY_STATS;
  let v = 0;
  if (liked.has(id)) v += 1.5;
  if (st.rating > 0) v += (st.rating - 3) * 0.8;
  if (st.plays > 0) v += Math.min(1.5, Math.log2(1 + st.plays) * 0.4);
  return v;
}

/** How close a song is to the seeds: same artist counts most, then genre, then a similar year. */
export function similarity(t: Track, seeds: readonly Track[]): number {
  if (!seeds.length) return 0;
  const g = genreKey(t);
  // "A feat. B" shares an artist with A's and with B's songs.
  const names = (x: Track) => artistsOf(x).map((n) => normalizeText(n.trim())).filter(Boolean);
  const mine = new Set(names(t));
  let best = 0;
  seeds.forEach((s, i) => {
    // The newest seeds count most.
    const w = 0.6 + 0.4 * ((i + 1) / seeds.length);
    let v = 0;
    if (names(s).some((n) => mine.has(n))) v += 4;
    if (g && g === genreKey(s)) v += 2.5;
    if (t.year && s.year && Math.abs(t.year - s.year) <= 5) v += 0.8;
    best = Math.max(best, v * w);
  });
  return best;
}

/** Pick up to `count` songs for the radio. Similar songs first, then favourites, then anything. */
export function pickRadio(input: RadioInput): Track[] {
  const rand = mulberry32((input.seed ?? Date.now()) >>> 0);
  const seen = new Set<string>();
  const pool: { t: Track; sim: number; weight: number }[] = [];
  for (const t of input.candidates) {
    if (input.exclude.has(t.id) || seen.has(t.id)) continue;
    seen.add(t.id);
    const st = input.stats(t.id);
    if (oftenSkipped(st)) continue;
    const sim = similarity(t, input.seeds);
    const fav = favouriteScore(t.id, st, input.liked);
    pool.push({ t, sim, weight: Math.max(0.05, sim + fav + 0.3) });
  }
  const out: Track[] = [];
  const perArtist = new Map<string, number>();
  const take = (group: typeof pool, limitArtists: boolean) => {
    const left = group.slice();
    while (out.length < input.count && left.length) {
      // Weighted random choice: higher scores are likelier, but not certain.
      let total = 0;
      for (const p of left) total += p.weight * p.weight;
      let r = rand() * total;
      let i = 0;
      for (; i < left.length - 1; i++) { r -= left[i].weight * left[i].weight; if (r <= 0) break; }
      const [p] = left.splice(i, 1);
      const a = artistKey(p.t);
      if (limitArtists && (perArtist.get(a) ?? 0) >= PER_ARTIST) continue;
      if (out.some((o) => o.id === p.t.id)) continue;
      perArtist.set(a, (perArtist.get(a) ?? 0) + 1);
      out.push(p.t);
    }
  };
  take(pool.filter((p) => p.sim > 0), true);
  take(pool.filter((p) => p.sim === 0), true);
  // Not enough without the per-artist limit (a small library): allow more by one artist.
  take(pool.filter((p) => !out.includes(p.t)), false);
  return out;
}

/** Radio for a backend: candidates come from the library (with its add dates stripped). */
export function radioFromLibrary(library: readonly (Track & { addedAt?: string | null })[], seeds: readonly Track[], exclude: readonly string[],
  count: number, stats: (id: string) => TrackStats | undefined, liked: ReadonlySet<string>): Track[] {
  const n = Math.max(0, Math.min(50, Math.floor(count) || 0));
  if (!n) return [];
  const ex = new Set(exclude);
  for (const s of seeds) ex.add(s.id);
  return pickRadio({ seeds: seeds.slice(-5), candidates: library, exclude: ex, stats, liked, count: n })
    .map((t) => { const { addedAt: _a, ...rest } = t as Track & { addedAt?: unknown }; return rest as Track; });
}

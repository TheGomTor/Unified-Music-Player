import type { Track } from './track';
import type { TrackStats } from './stats';
import { lyricsQuery } from './lyrics';

/**
 * Duplicate finder: the same song more than once in the library (a phone file and a Spotify copy, the
 * same file in two folders…). Same title and artist, ignoring case, accents and upload extras such as
 * "(Remastered)", "(Official Video)" or "feat. X", with lengths within DUPLICATE_TOLERANCE_SEC.
 * Pure: both backends call `findDuplicates` on their visible songs, so they agree.
 */
export const DUPLICATE_TOLERANCE_SEC = 3;

export interface DuplicateGroup {
  key: string;
  /** The suggested copy to keep first, then the others (best first). */
  tracks: Track[];
  /** Id of the suggested copy to keep. */
  keep: string;
}

/** One group to tidy up: keep one copy, remove the rest. */
export interface DuplicateMerge { keep: string; remove: string[] }

function norm(s: string) {
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
}

const FEAT = /\s+(?:feat\.?|ft\.?|featuring)\s.*$/i;
const EXTRA = /\s*[([][^)\]]*\b(?:remaster(?:ed)?|mono|stereo|explicit|clean|deluxe|bonus track|album version|single version)\b[^)\]]*[)\]]/gi;

/** The title + artist part of the match (length is compared separately). */
export function duplicateKey(t: { title: string; artist: string }): string {
  const q = lyricsQuery({ title: t.title, artist: t.artist });
  const title = norm(q.title.replace(EXTRA, '').replace(FEAT, '').replace(/\s+-\s+(?:\d{4}\s+)?(?:remaster(?:ed)?|mono|stereo)(?:\s+\d{4})?(?:\s+version)?$/i, ''));
  const artist = norm(q.artist.replace(FEAT, '')).replace(/^the\s+/, '');
  return title && artist ? `${artist}\u0001${title}` : '';
}

const LOSSLESS = new Set(['flac', 'wav', 'alac', 'aiff', 'aif', 'ape', 'wv', 'dsf']);
const GOOD = new Set(['m4a', 'aac', 'ogg', 'opus', 'oga']);
function formatRank(f: string | null | undefined) {
  const x = (f ?? '').toLowerCase();
  return LOSSLESS.has(x) ? 3 : GOOD.has(x) ? 2 : x === 'mp3' ? 1 : 0;
}

/**
 * Best copy first: a file of your own over a streaming copy, then the better format (lossless,
 * then AAC/Ogg, then MP3), then the most played, then one with a cover; ties keep the id order.
 */
export function compareKeep(a: Track, b: Track, stats: (id: string) => TrackStats | undefined): number {
  return (Number(b.kind === 'local') - Number(a.kind === 'local'))
    || (formatRank(b.format) - formatRank(a.format))
    || ((stats(b.id)?.plays ?? 0) - (stats(a.id)?.plays ?? 0))
    || (Number(b.hasArtwork) - Number(a.hasArtwork))
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** Groups of two or more copies of the same song, sorted by artist then title. */
export function findDuplicates(tracks: Iterable<Track>, stats: (id: string) => TrackStats | undefined = () => undefined, tolerance = DUPLICATE_TOLERANCE_SEC): DuplicateGroup[] {
  const byKey = new Map<string, Track[]>();
  for (const t of tracks) {
    const k = duplicateKey(t);
    if (!k) continue;
    const l = byKey.get(k);
    if (l) l.push(t); else byKey.set(k, [t]);
  }
  const groups: DuplicateGroup[] = [];
  for (const [key, list] of byKey) {
    if (list.length < 2) continue;
    // Split by length: a run of songs each within `tolerance` of the run's first one.
    const known = list.filter((t) => t.durationSec != null && t.durationSec > 0).sort((a, b) => a.durationSec! - b.durationSec!);
    const unknown = list.filter((t) => !(t.durationSec != null && t.durationSec > 0));
    const runs: Track[][] = [];
    for (const t of known) {
      const run = runs[runs.length - 1];
      if (run && t.durationSec! - run[0].durationSec! <= tolerance) run.push(t); else runs.push([t]);
    }
    // A song of unknown length goes with the only run there is (it can't be told apart otherwise).
    if (runs.length <= 1) runs.splice(0, runs.length, [...(runs[0] ?? []), ...unknown]);
    runs.forEach((run, i) => {
      if (run.length < 2) return;
      const sorted = [...run].sort((a, b) => compareKeep(a, b, stats));
      groups.push({ key: runs.length > 1 ? `${key}\u0001${i}` : key, tracks: sorted, keep: sorted[0].id });
    });
  }
  return groups.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** Play counts of the copies added up on the one kept: plays and skips summed, latest play, its own rating else the best. */
export function combineStats(keep: TrackStats | undefined, others: (TrackStats | undefined)[]): TrackStats {
  const all = [keep, ...others].filter((s): s is TrackStats => Boolean(s));
  const latest = all.map((s) => s.lastPlayed).filter((x): x is string => Boolean(x)).sort().pop() ?? null;
  return {
    plays: all.reduce((n, s) => n + s.plays, 0),
    skips: all.reduce((n, s) => n + s.skips, 0),
    lastPlayed: latest,
    rating: keep?.rating || Math.max(0, ...others.map((s) => s?.rating ?? 0)),
  };
}

/** Merges from untrusted input: a kept id and the ids to remove (never the kept one), each id used once. */
export function cleanMerges(input: unknown): DuplicateMerge[] {
  if (!Array.isArray(input)) return [];
  const used = new Set<string>();
  const out: DuplicateMerge[] = [];
  for (const m of input) {
    const keep = (m as DuplicateMerge)?.keep;
    const remove = (m as DuplicateMerge)?.remove;
    if (typeof keep !== 'string' || !keep || used.has(keep) || !Array.isArray(remove)) continue;
    const ids = [...new Set(remove.filter((x): x is string => typeof x === 'string' && Boolean(x) && x !== keep && !used.has(x)))];
    if (!ids.length) continue;
    used.add(keep); for (const id of ids) used.add(id);
    out.push({ keep, remove: ids });
  }
  return out;
}

/**
 * A playlist's song ids after merging: a removed copy becomes the kept one in its place, unless the
 * kept one is already in the playlist (then the copy just goes). Null when nothing changes.
 */
export function mergePlaylistIds(ids: string[], replace: Map<string, string>): string[] | null {
  if (!ids.some((id) => replace.has(id))) return null;
  const present = new Set(ids.filter((id) => !replace.has(id)));
  const out: string[] = [];
  for (const id of ids) {
    const to = replace.get(id);
    if (to === undefined) { out.push(id); continue; }
    if (present.has(to)) continue;
    present.add(to);
    out.push(to);
  }
  return out;
}

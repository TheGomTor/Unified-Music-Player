import { pickYouTubeReplacement, replacementQuery, type Track } from '@ump/core';
import type { Backend } from '../backend/types';
import { logWarn } from '../log/errorLog';

/**
 * Another copy of a YouTube song whose owner won't let it play outside YouTube: one search (100 quota units), the
 * same song by the same artist at about the same length (core pickYouTubeReplacement). A saved song is replaced in the
 * library, likes and playlists too. Answers are remembered (localStorage `ump.ytReplaced.v1`): a copy forever, "none
 * found" for 7 days, so the same blocked song doesn't spend quota again.
 */
const KEY = 'ump.ytReplaced.v1';
const NONE_DAYS = 7;
type Memo = Record<string, { track: Track } | { none: number }>;

function load(): Memo {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? '{}'); return v && typeof v === 'object' ? v as Memo : {}; } catch { return {}; }
}
function save(m: Memo) {
  try { localStorage.setItem(KEY, JSON.stringify(m)); } catch { /* full: forget */ }
}

export async function findYouTubeReplacement(backend: Backend, track: Track, now = Date.now()): Promise<Track | null> {
  const yt = backend.youtube;
  if (!yt || !(await yt.hasKey())) return null;
  const memo = load();
  const known = memo[track.id];
  let found: Track | null = null;
  if (known && 'track' in known) found = known.track;
  else if (known && 'none' in known && now - known.none < NONE_DAYS * 86_400_000) return null;
  else {
    const page = await yt.search(replacementQuery(track));
    found = pickYouTubeReplacement(track, page.items);
    memo[track.id] = found ? { track: found } : { none: now };
    save(memo);
  }
  if (!found) return null;
  try { await backend.replaceSavedTrack?.(track.id, found); } catch (e) {
    logWarn('playback', `Couldn't move "${track.title}" to its other copy in the library: ${e instanceof Error ? e.message : String(e)}`, track.id);
  }
  return found;
}

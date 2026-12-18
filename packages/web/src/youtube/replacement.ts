import { pickYouTubeReplacement, replacementQuery, type Track } from '@ump/core';
import type { Backend, YouTubeSource } from '../backend/types';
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

/**
 * Another playable upload of the same song, remembered like above. `search` false = only a remembered answer (no
 * quota spent). Nothing in the library changes here.
 */
export async function youTubeCopy(yt: Pick<YouTubeSource, 'hasKey' | 'search'> | undefined, track: Track, now = Date.now(), search = true): Promise<Track | null> {
  if (!yt || !(await yt.hasKey())) return null;
  const memo = load();
  const known = memo[track.id];
  if (known && 'track' in known) return known.track;
  if (known && 'none' in known && now - known.none < NONE_DAYS * 86_400_000) return null;
  if (!search) return null;
  const page = await yt.search(replacementQuery(track));
  const found = pickYouTubeReplacement(track, page.items);
  memo[track.id] = found ? { track: found } : { none: now };
  save(memo);
  return found;
}

export async function findYouTubeReplacement(backend: Backend, track: Track, now = Date.now()): Promise<Track | null> {
  const found = await youTubeCopy(backend.youtube, track, now);
  if (!found) return null;
  try { await backend.replaceSavedTrack?.(track.id, found); } catch (e) {
    logWarn('playback', `Couldn't move "${track.title}" to its other copy in the library: ${e instanceof Error ? e.message : String(e)}`, track.id);
  }
  return found;
}

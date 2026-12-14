import { backend, type RemovedTrack } from '../backend';
import { logError, logWarn } from '../log/errorLog';

/** Library › Removed: songs removed more than AUTO_DELETE_DAYS ago are deleted for good at start-up (switch on by default). */
export const AUTO_DELETE_KEY = 'ump.removedAutoDelete.v1';
export const AUTO_DELETE_DAYS = 7;

export function autoDeleteOn(): boolean {
  try { return localStorage.getItem(AUTO_DELETE_KEY) !== 'false'; } catch { return true; }
}
export function setAutoDelete(on: boolean) {
  try { localStorage.setItem(AUTO_DELETE_KEY, on ? 'true' : 'false'); } catch { /* storage full or off */ }
}

/** Ids of removed songs that were removed more than `days` days before `now`. */
export function dueForDelete(tracks: Pick<RemovedTrack, 'id' | 'removedAt'>[], now: number, days = AUTO_DELETE_DAYS): string[] {
  const cutoff = now - days * 86_400_000;
  return tracks.filter((t) => { const at = Date.parse(t.removedAt); return Number.isFinite(at) && at < cutoff; }).map((t) => t.id);
}

/** Delete the songs that are due. Phone files make Android ask once; refused ones stay and are asked about next time. */
export async function runAutoDelete(now = Date.now()): Promise<{ deleted: number; kept: number } | null> {
  if (!autoDeleteOn()) return null;
  try {
    const { tracks } = await backend.removedTracks();
    const due = dueForDelete(tracks, now);
    if (!due.length) return null;
    const r = await backend.deleteRemoved(due);
    if (r.kept) logWarn('library', `Auto delete: ${r.kept} removed song file(s) were not deleted (not allowed); asking again next time`);
    return r;
  } catch (e) {
    logError('library', `Auto delete of removed songs failed: ${(e as Error).message}`);
    return null;
  }
}

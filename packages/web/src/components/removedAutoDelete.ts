import { isAddedFolderSong } from '@ump/core';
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

/** Songs from folders added by hand: Android doesn't ask before deleting their files, so Tunebridge does. */
export function isFolderFile(t: Pick<RemovedTrack, 'id' | 'providerId'>): boolean {
  return t.providerId === 'local' && isAddedFolderSong(t.id.slice(t.id.indexOf(':') + 1));
}

const askFolderFiles = (n: number) =>
  window.confirm(`Delete ${n} song file${n === 1 ? '' : 's'} from your phone for good? ${n === 1 ? 'It was' : 'They were'} removed over ${AUTO_DELETE_DAYS} days ago from a folder you added. "Cancel" keeps ${n === 1 ? 'it' : 'them'} in Library › Removed and asks again next time.`);

/**
 * Delete the songs that are due. Phone files make Android ask once; files from added folders are asked about here first
 * (Android doesn't ask for those). Refused ones stay and are asked about next time.
 */
export async function runAutoDelete(now = Date.now(), confirmFolderFiles: (n: number) => boolean | Promise<boolean> = askFolderFiles): Promise<{ deleted: number; kept: number } | null> {
  if (!autoDeleteOn()) return null;
  try {
    const { tracks } = await backend.removedTracks();
    let due = dueForDelete(tracks, now);
    const folder = new Set(tracks.filter((t) => isFolderFile(t)).map((t) => t.id));
    const dueFolder = due.filter((id) => folder.has(id));
    if (dueFolder.length && !(await confirmFolderFiles(dueFolder.length))) due = due.filter((id) => !folder.has(id));
    if (!due.length) return null;
    const r = await backend.deleteRemoved(due);
    if (r.kept) logWarn('library', `Auto delete: ${r.kept} removed song file(s) were not deleted (not allowed); asking again next time`);
    return r;
  } catch (e) {
    logError('library', `Auto delete of removed songs failed: ${(e as Error).message}`);
    return null;
  }
}

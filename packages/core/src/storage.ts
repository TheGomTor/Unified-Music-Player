/** What the phone keeps, grouped for Settings › Storage, and which stored copies a tidy-up may drop. Pure: no I/O. */

export type StorageGroup = 'library' | 'covers' | 'lyrics' | 'artists' | 'history' | 'other';

export const STORAGE_GROUP_LABEL: Record<StorageGroup, string> = {
  library: 'Library and playlists',
  covers: 'Downloaded covers',
  lyrics: 'Lyrics',
  artists: 'Artist info and similar music',
  history: 'Listening history',
  other: 'Settings and other',
};

/** Which group a stored key belongs to. */
export function storageGroupOf(key: string): StorageGroup {
  if (key.startsWith('art.')) return 'covers';
  if (key.startsWith('lyrics.')) return 'lyrics';
  if (key.startsWith('artistInfo.') || key.startsWith('similar.')) return 'artists';
  if (key.startsWith('listens.')) return 'history';
  if (key.startsWith('catalog.') || key.startsWith('playlists') || key.startsWith('likes') || key.startsWith('stats') || key.startsWith('removed') || key.startsWith('smart')) return 'library';
  return 'other';
}

/** Rough size in bytes of a stored value (text counted one byte a character, binary by its length). */
export function storedSize(v: unknown, depth = 0): number {
  if (v == null) return 4;
  if (typeof v === 'string') return v.length;
  if (typeof v === 'number') return 8;
  if (typeof v === 'boolean') return 4;
  if (ArrayBuffer.isView(v)) return v.byteLength;
  if (v instanceof ArrayBuffer) return v.byteLength;
  if (depth > 40) return 0;
  if (Array.isArray(v)) { let n = 2; for (const x of v) n += storedSize(x, depth + 1) + 1; return n; }
  if (typeof v === 'object') {
    let n = 2;
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) n += k.length + 3 + storedSize(x, depth + 1);
    return n;
  }
  return 0;
}

/** Lyrics looked up for a song (not a fix the user chose). */
export function lyricsCacheId(key: string): string | null {
  if (!key.startsWith('lyrics.') || key.startsWith('lyrics.fix.')) return null;
  return key.slice('lyrics.'.length);
}

/** Copies kept only to save looking them up again: Clear caches drops these (fixes and settings stay). */
export function isClearableCache(key: string): boolean {
  return lyricsCacheId(key) !== null || key.startsWith('artistInfo.') || key.startsWith('similar.');
}

/** Artist info / similar music not looked at for this long is dropped by the tidy-up. */
export const ARTIST_CACHE_KEEP_MS = 180 * 24 * 3600 * 1000;
/** The tidy-up runs at most this often. */
export const TIDY_EVERY_MS = 7 * 24 * 3600 * 1000;

export interface TidyPlan { lyrics: string[]; artists: string[] }

/**
 * Which stored copies the tidy-up drops: lyrics of songs the app no longer knows (not in the library, Removed, Liked or a
 * playlist) and artist lookups older than ARTIST_CACHE_KEEP_MS (`at` = when looked up, ms). Lyrics fixes are never dropped.
 */
export function planTidy(keys: string[], knownIds: Set<string>, artistAt: (key: string) => number | null, now: number): TidyPlan {
  const lyrics: string[] = [];
  const artists: string[] = [];
  for (const k of keys) {
    const id = lyricsCacheId(k);
    if (id !== null) { if (!knownIds.has(id)) lyrics.push(k); continue; }
    if (k.startsWith('artistInfo.') || k.startsWith('similar.')) {
      const at = artistAt(k);
      if (at === null || now - at > ARTIST_CACHE_KEEP_MS) artists.push(k);
    }
  }
  return { lyrics, artists };
}

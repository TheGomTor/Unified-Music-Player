/** The song details the user can edit; written into the music file itself. '' means the tag is absent. */
export interface SongTags { title: string; artist: string; album: string }

export const SONG_TAG_FIELDS = ['title', 'artist', 'album'] as const;
const MAX_LEN = 500;

/** Trim, replace control characters and cap length. Throws on a missing field or an empty title. */
export function cleanSongTags(input: unknown): SongTags {
  if (!input || typeof input !== 'object') throw new TypeError('expected {title, artist, album}');
  const out = {} as SongTags;
  for (const k of SONG_TAG_FIELDS) {
    const v = (input as Record<string, unknown>)[k];
    if (typeof v !== 'string') throw new TypeError(`${k} must be a string`);
    out[k] = v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, MAX_LEN);
  }
  if (!out.title) throw new TypeError('title cannot be empty');
  return out;
}

/** Whether we can write tags into a local file of this format (Opus/raw AAC aren't supported on Android). */
/** A phone song from a folder added by hand (Settings › Sources › Add a folder): ids "d" + 16 hex, not MediaStore's numbers. */
export function isAddedFolderSong(sourceId: string): boolean {
  return /^d[0-9a-f]{16}$/.test(sourceId);
}

export function canEditTagsOf(format: string | null | undefined): boolean {
  return ['mp3', 'flac', 'ogg', 'oga', 'm4a', 'mp4', 'm4b', 'wav'].includes((format ?? '').toLowerCase());
}

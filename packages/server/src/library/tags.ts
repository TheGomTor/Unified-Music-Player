import path from 'node:path';
import { parseFile } from 'music-metadata';
import { File, TagTypes } from 'node-taglib-sharp';

import { cleanSongTags, type SongTags } from '@ump/core';

export type TagFields = SongTags;
export const cleanTags = cleanSongTags;

/** What the file's own tags say (not the path-based fallbacks the library shows for untagged files). */
export async function readFileTags(file: string): Promise<TagFields> {
  const c = (await parseFile(file, { skipCovers: true, duration: false })).common;
  return { title: c.title?.trim() ?? '', artist: c.artist?.trim() ?? '', album: c.album?.trim() ?? '' };
}

/**
 * Lyrics in the file's tags (ID3 USLT/SYLT, Vorbis LYRICS, MP4 ©lyr), as text: synchronized lyrics are turned
 * into LRC lines so core parseLyrics reads them the same way. Null when there are none.
 */
export async function readFileLyrics(file: string): Promise<string | null> {
  const tags = (await parseFile(file, { skipCovers: true, duration: false })).common.lyrics ?? [];
  const lrc = (ms: number) => {
    const m = Math.floor(ms / 60000), s = (ms % 60000) / 1000;
    return `[${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}]`;
  };
  for (const t of tags) {
    // timeStampFormat 2 = milliseconds (1 = MPEG frames, which can't be turned into times here).
    const synced = (t.syncText ?? []).filter((l) => typeof l.timestamp === 'number');
    if (synced.length && t.timeStampFormat === 2) return synced.map((l) => `${lrc(l.timestamp!)}${l.text}`).join('\n');
  }
  for (const t of tags) {
    const text = typeof t === 'string' ? t : t.text ?? (t.syncText ?? []).map((l) => l.text).join('\n');
    if (text && text.trim()) return text;
  }
  return null;
}

/**
 * Write title/artist/album into the file's tags, leaving every other tag and the audio untouched.
 * WAV keeps tags in both a RIFF INFO chunk and ID3; taglib can't map every INFO field back, so the
 * INFO chunk is dropped after its values are carried into the ID3 tag (which every reader prefers).
 */
export async function writeFileTags(file: string, tags: TagFields): Promise<void> {
  const isWav = path.extname(file).toLowerCase() === '.wav';
  const before = isWav ? (await parseFile(file, { skipCovers: true, duration: false })).common : null;
  const f = File.createFromPath(file);
  try {
    if (isWav && before) {
      const id3 = f.getTag(TagTypes.Id3v2, true);
      id3.albumArtists = before.albumArtist ? [before.albumArtist] : id3.albumArtists;
      const tn = [before.trackNumber].flat()[0]; if (tn) id3.track = Number(tn);
      const dn = [before.discNumber].flat()[0]; if (dn) id3.disc = Number(dn);
      if (before.year) id3.year = before.year;
      if (before.genres?.length) id3.genres = before.genres;
      f.removeTags(TagTypes.RiffInfo);
    }
    f.tag.title = tags.title || (undefined as unknown as string);
    f.tag.performers = tags.artist ? [tags.artist] : [];
    f.tag.album = tags.album || (undefined as unknown as string);
    f.save();
  } finally {
    f.dispose();
  }
}

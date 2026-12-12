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

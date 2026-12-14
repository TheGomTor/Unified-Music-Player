import { m3uFileName } from '@ump/core';
import { backend } from '../backend';
import { useAppData } from '../AppData';
import { go, href } from '../ui/router';
import { pickTextFile, shareFile } from '../ui/shareFile';
import { plural } from '../pages/shared';

/** Share songs as an .m3u8 playlist file (other players and computers read it). */
export async function shareM3U(trackIds: string[], name: string, toast: (m: string) => void) {
  try {
    const text = await backend.playlistM3U(trackIds, name);
    await shareFile({ text, fileName: m3uFileName(name), mimeType: 'audio/x-mpegurl', title: `${name} (playlist file)` });
  } catch (e) { toast(`Couldn't export the playlist: ${(e as Error).message}`); }
}

/** Pick an .m3u/.m3u8 file and make a playlist of the songs found in the library. */
export function useImportM3U() {
  const { reloadPlaylists, toast } = useAppData();
  return async () => {
    const f = await pickTextFile('.m3u,.m3u8,audio/x-mpegurl,audio/mpegurl,application/vnd.apple.mpegurl');
    if (!f) return;
    try {
      const r = await backend.importM3U(f.text, f.name.replace(/\.m3u8?$/i, ''));
      await reloadPlaylists();
      const missed = r.unmatched.length;
      if (!r.matched && missed) toast(`Couldn't find any of the ${plural(missed, 'song')} in "${f.name}" in your library`);
      else toast(`Made "${r.name}" with ${plural(r.matched, 'song')}${missed ? `; ${plural(missed, 'song')} not found in your library` : ''}`);
      if (missed) {
        const list = r.unmatched.slice(0, 15).map((e) => `• ${e.artist && e.title ? `${e.artist} - ${e.title}` : e.title ?? e.location}`).join('\n');
        window.alert(`Not found in your library (${missed}):\n\n${list}${missed > 15 ? `\n…and ${missed - 15} more` : ''}`);
      }
      go(href.playlist(r.playlistId));
    } catch (e) { toast(`Couldn't import the playlist: ${(e as Error).message}`); }
  };
}

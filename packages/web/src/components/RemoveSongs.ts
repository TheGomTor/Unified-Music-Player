import { useCallback } from 'react';
import { backend } from '../backend';
import { useAppData } from '../AppData';
import { usePlayer } from '../player/PlayerContext';

/**
 * Remove songs from the library (hidden everywhere, out of playlists, Liked and the queue; files are
 * never touched). With `undo`, the toast offers Undo: the songs and their likes come back (playlists
 * aren't refilled, as with Library › Removed › Restore).
 */
export function useRemoveFromLibrary() {
  const player = usePlayer();
  const { toast, reloadLibrary, likes, refreshLikes } = useAppData();
  return useCallback(async (trackIds: string[], what: string, opts: { undo?: boolean } = {}) => {
    if (!trackIds.length) return;
    const ids = new Set(trackIds);
    const liked = likes.tracks.filter((t) => ids.has(t.trackId));
    try {
      await backend.removeTracks(trackIds);
      player.removeTracks(trackIds);
      await reloadLibrary();
      await refreshLikes();
    } catch (e) { toast(`Couldn't remove ${what}: ${(e as Error).message}`); return; }
    toast(`Removed ${what} — restore from Library › Removed`, opts.undo ? {
      label: 'Undo',
      run: () => {
        (async () => {
          await backend.restoreTracks(trackIds);
          if (liked.length) await backend.restoreLikedTracks(liked);
          await reloadLibrary();
          await refreshLikes();
        })().catch((e) => toast(`Couldn't undo: ${(e as Error).message}`));
      },
    } : undefined);
  }, [player, toast, reloadLibrary, likes, refreshLikes]);
}

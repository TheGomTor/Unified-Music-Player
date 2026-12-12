import type { Track } from '@ump/core';
import { backend } from '../backend';
import { useAppData } from '../AppData';
import { usePlayer } from '../player/PlayerContext';
import { Menu } from './common';

/** "⋯" menu: play next, add to queue, add to (new) playlist, remove from library. Works for any source. */
export function TrackActions({ tracks, label = '⋯', extra, allowRemove = true }: { tracks: Track[]; label?: string; extra?: (close: () => void) => React.ReactNode; allowRemove?: boolean }) {
  const player = usePlayer();
  const { playlists, reloadPlaylists, reloadLibrary, toast } = useAppData();
  const n = tracks.length;
  const what = n === 1 ? `"${tracks[0].title}"` : `${n} tracks`;

  const addTo = async (id: number, name: string) => {
    try { await backend.appendToPlaylist(id, tracks.map((t) => t.id)); await reloadPlaylists(); toast(`Added ${what} to ${name}`); }
    catch (e) { toast(`Couldn't add: ${(e as Error).message}`); }
  };
  const addToNew = async () => {
    const name = window.prompt('New playlist name', n === 1 ? tracks[0].album : 'New playlist');
    if (!name?.trim()) return;
    try { await backend.createPlaylist(name, tracks.map((t) => t.id)); await reloadPlaylists(); toast(`Created ${name}`); }
    catch (e) { toast(`Couldn't create: ${(e as Error).message}`); }
  };

  const removeFromLibrary = async () => {
    const msg = `Remove ${what} from your library?\n\nIt will also be taken out of every playlist and the queue. Rescans and syncs won't bring it back — restore it any time from Library › Removed.`;
    if (!window.confirm(msg)) return;
    try {
      const ids = tracks.map((t) => t.id);
      const r = await backend.removeTracks(ids);
      player.removeTracks(ids);
      await reloadLibrary();
      toast(r.removed ? `Removed ${what}${r.playlistEntries ? ` (and ${r.playlistEntries} playlist entr${r.playlistEntries === 1 ? 'y' : 'ies'})` : ''} — restore from Library › Removed` : 'Already removed');
    } catch (e) { toast(`Couldn't remove: ${(e as Error).message}`); }
  };

  return (
    <Menu label={label}>
      {(close) => (
        <>
          <button role="menuitem" disabled={!n} onClick={() => { player.playNext(tracks); toast(`${what} will play next`); close(); }}>Play next</button>
          <button role="menuitem" disabled={!n} onClick={() => { player.enqueue(tracks); toast(`Added ${what} to queue`); close(); }}>Add to queue</button>
          <div className="menu-sep" />
          <div className="menu-label">Add to playlist</div>
          {playlists.map((p) => (
            <button role="menuitem" key={p.id} disabled={!n} onClick={() => { addTo(p.id, p.name); close(); }}>{p.name}</button>
          ))}
          <button role="menuitem" disabled={!n} onClick={() => { close(); addToNew(); }}>＋ New playlist…</button>
          {extra?.(close)}
          {allowRemove && (
            <>
              <div className="menu-sep" />
              <button role="menuitem" className="danger" disabled={!n} onClick={() => { close(); removeFromLibrary(); }}>🗑 Remove from library…</button>
            </>
          )}
        </>
      )}
    </Menu>
  );
}

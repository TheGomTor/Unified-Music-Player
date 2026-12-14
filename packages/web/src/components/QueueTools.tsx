import { playOrder } from '@ump/core';
import { backend } from '../backend';
import { useAppData } from '../AppData';
import { usePlayer, usePlayerState } from '../player/PlayerContext';
import { href } from '../ui/router';
import { Icon } from '../ui/icons';

/** "Save as playlist": the queue, in play order, becomes a new playlist. */
export function useSaveQueue() {
  const { queue } = usePlayerState();
  const { reloadPlaylists, toast, saveTracks } = useAppData();
  const tracks = playOrder(queue).map((i) => i.track);
  const save = async () => {
    if (!tracks.length) return;
    const d = new Date();
    const name = window.prompt('Name for the new playlist', `Queue ${d.toLocaleDateString()}`);
    if (!name?.trim()) return;
    try {
      await saveTracks(tracks);
      const p = await backend.createPlaylist(name.trim(), tracks.map((t) => t.id));
      await reloadPlaylists();
      toast(`Saved the queue as ${p.name}`, { label: 'Open', run: () => { location.hash = href.playlist(p.id); } });
    } catch (e) {
      toast(`Couldn't save the queue: ${(e as Error).message}`);
    }
  };
  return { save, disabled: tracks.length === 0 };
}

/** Endless radio switch: similar songs from the library are added before the queue runs out. */
export function EndlessSwitch({ compact = false }: { compact?: boolean }) {
  const player = usePlayer();
  const { endless, queue } = usePlayerState();
  const repeat = queue.repeat !== 'off';
  return (
    <label className={`endless-switch${compact ? ' compact' : ''}`}>
      <Icon name="infinity" size={20} />
      <span className="endless-text">
        <span className="endless-label">Endless</span>
        {!compact && <span className="endless-hint">{repeat
          ? 'Repeat is on, so the queue loops instead.'
          : 'Keeps playing similar songs from your library when the queue runs out.'}</span>}
      </span>
      <input type="checkbox" role="switch" checked={endless} onChange={(e) => player.setEndless(e.target.checked)} />
    </label>
  );
}

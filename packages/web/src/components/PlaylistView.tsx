import { useCallback, useEffect, useState } from 'react';
import type { Playlist, Track } from '@ump/core';
import { backend } from '../backend';
import { useAppData } from '../AppData';
import { usePlayer } from '../player/PlayerContext';
import { TrackTable } from './TrackTable';

export function PlaylistView({ id, onDeleted }: { id: number; onDeleted: () => void }) {
  const player = usePlayer();
  const { reloadPlaylists, toast, playlistVersion, libraryVersion } = useAppData();
  const [pl, setPl] = useState<Playlist | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => backend.playlist(id).then((p) => { setPl(p); setError(null); }).catch((e) => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load, playlistVersion, libraryVersion]);

  if (error) return <section className="view"><div className="notice error">{error}</div></section>;
  if (!pl) return <section className="view"><p className="muted">Loading…</p></section>;

  const playable = pl.entries.map((e) => e.track).filter((t): t is Track => t !== null);
  const local = playable.filter((t) => t.kind === 'local').length;
  const save = async (ids: string[]) => {
    setPl(await backend.setPlaylistEntries(id, ids));
    await reloadPlaylists();
  };
  const ids = pl.entries.map((e) => e.trackId);
  const playFrom = (i: number) => {
    // Unavailable entries are skipped; keep the clicked entry as the start.
    const before = pl.entries.slice(0, i).filter((e) => e.track).length;
    player.playTracks(playable, before);
  };

  return (
    <section className="view">
      <header className="view-head">
        <div className="eyebrow">Playlist</div>
        <h1>{pl.name}</h1>
        <p className="muted">
          {pl.entries.length} tracks · {local} local · {playable.length - local} streaming
          {pl.entries.length > playable.length && ` · ${pl.entries.length - playable.length} unavailable`}
        </p>
        <div className="actions-row">
          <button className="btn primary" disabled={!playable.length} onClick={() => player.playTracks(playable, 0)}>▶ Play</button>
          <button className="btn" disabled={!playable.length} onClick={() => { player.setShuffle(true); player.playTracks(playable, Math.floor(Math.random() * playable.length)); }}>🔀 Shuffle</button>
          <button className="btn" disabled={!playable.length} onClick={() => { player.enqueue(playable); toast(`Queued ${playable.length} tracks`); }}>＋ Queue</button>
          <button className="btn" onClick={async () => {
            const name = window.prompt('Rename playlist', pl.name);
            if (name?.trim()) { setPl(await backend.renamePlaylist(id, name)); await reloadPlaylists(); }
          }}>Rename</button>
          <button className="btn danger" onClick={async () => {
            if (!window.confirm(`Delete playlist "${pl.name}"? Tracks are not deleted.`)) return;
            await backend.deletePlaylist(id); await reloadPlaylists(); toast(`Deleted ${pl.name}`); onDeleted();
          }}>Delete</button>
        </div>
      </header>
      <TrackTable
        rows={pl.entries.map((e) => ({ key: `${e.position}`, track: e.track, placeholder: e.missing ?? undefined }))}
        highlightKey={null}
        onPlay={playFrom}
        onReorder={(from, to) => { const next = ids.slice(); const [m] = next.splice(from, 1); next.splice(to, 0, m); save(next); }}
        rowExtra={(_r, i) => (
          <button className="icon-btn" title="Remove from playlist" aria-label="Remove from playlist" onClick={() => save(ids.filter((_, j) => j !== i))}>✕</button>
        )}
        empty="This playlist is empty. Add tracks from the Library with the ⋯ menu — local and streaming tracks can be mixed."
      />
    </section>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { playlistArt, type Playlist, type Track } from '@ump/core';
import { backend } from '../backend';
import { useAppData } from '../AppData';
import { usePlayer } from '../player/PlayerContext';
import { PlaylistTile } from '../components/Cards';
import { TrackList } from '../components/TrackList';
import { ReorderList } from '../components/Reorder';
import { Artwork } from '../components/common';
import { Icon } from '../ui/icons';
import { go, href } from '../ui/router';
import { PageHead, PlayRow, formatLong, plural } from './shared';

export function PlaylistPage({ id }: { id: number }) {
  const player = usePlayer();
  const { reloadPlaylists, toast, playlistVersion, libraryVersion } = useAppData();
  const [pl, setPl] = useState<Playlist | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  const load = useCallback(() => backend.playlist(id).then((p) => { setPl(p); setError(null); }).catch((e) => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load, playlistVersion, libraryVersion]);

  if (error) return <div className="page"><PageHead back={href.library('playlists')} /><div className="notice error">{error}</div></div>;
  if (!pl) return <div className="page"><PageHead back={href.library('playlists')} /><div className="muted pad">Loading…</div></div>;

  const playable = pl.entries.map((e) => e.track).filter((t): t is Track => t !== null);
  const ids = pl.entries.map((e) => e.trackId);
  const total = playable.reduce((s, t) => s + (t.durationSec ?? 0), 0);
  const unavailable = pl.entries.length - playable.length;
  const art = playlistArt(playable);
  const save = async (next: string[]) => { setPl(await backend.setPlaylistEntries(id, next)); await reloadPlaylists(); };
  const removeAt = (i: number) => save(ids.filter((_, j) => j !== i));
  const playFrom = (i: number) => player.playTracks(playable, pl.entries.slice(0, i).filter((e) => e.track).length);
  const rename = async () => {
    const name = window.prompt('Rename playlist', pl.name);
    if (name?.trim()) { setPl(await backend.renamePlaylist(id, name)); await reloadPlaylists(); }
  };
  const remove = async () => {
    if (!window.confirm(`Delete playlist "${pl.name}"? The songs stay in your library.`)) return;
    await backend.deletePlaylist(id); await reloadPlaylists(); toast(`Deleted ${pl.name}`); go(href.library('playlists'));
  };

  return (
    <div className="page detail">
      <PageHead back={href.library('playlists')} actions={
        <button className={`pill small${editing ? ' accent' : ''}`} onClick={() => setEditing((e) => !e)}>{editing ? <><Icon name="check" size={16} /> Done</> : <><Icon name="edit" size={16} /> Edit</>}</button>
      } />
      <div className="detail-hero">
        <div className="detail-art"><PlaylistTile name={pl.name} art={art} /></div>
        <div className="detail-text">
          <span className="eyebrow">Playlist</span>
          <h1>{pl.name}</h1>
          <span className="muted small">{[art.genre ? `Mostly ${art.genre}` : null, plural(pl.entries.length, 'song'), total ? formatLong(total) : null, unavailable ? `${unavailable} unavailable` : null].filter(Boolean).join(' · ')}</span>
        </div>
      </div>
      {editing ? (
        <>
          <div className="row-gap">
            <button className="pill" onClick={rename}><Icon name="edit" size={16} /> Rename</button>
            <button className="pill danger" onClick={remove}><Icon name="trash" size={16} /> Delete playlist</button>
          </div>
          {pl.entries.length === 0 ? <div className="empty">This playlist is empty.</div> : (
            <ReorderList items={pl.entries} keyOf={(e) => String(e.position)} removeLabel="Remove from playlist"
              onMove={(from, to) => { const next = ids.slice(); const [m] = next.splice(from, 1); next.splice(to, 0, m); save(next); }}
              onRemove={removeAt}
              render={(e) => (
                <div className={`qrow${e.track ? '' : ' unavailable'}`}>
                  <Artwork track={e.track} size={44} />
                  <span className="trow-text"><span className="trow-title">{e.track?.title ?? e.missing?.title ?? 'Unknown song'}</span><span className="trow-sub">{e.track?.artist ?? e.missing?.artist ?? ''}{!e.track && ' · unavailable'}</span></span>
                </div>
              )} />
          )}
        </>
      ) : (
        <>
          <PlayRow tracks={playable} title={pl.name} subtitle={plural(playable.length, 'song')} />
          <TrackList
            items={pl.entries.map((e) => ({ key: String(e.position), track: e.track, placeholder: e.missing ?? undefined }))}
            onPlay={playFrom}
            menuExtra={(_it, i) => [{ label: 'Remove from this playlist', icon: 'close', run: () => removeAt(i) }]}
            empty={<>This playlist is empty.<br />Add songs from anywhere with <Icon name="more" size={16} /> › Add to playlist.</>}
          />
        </>
      )}
    </div>
  );
}

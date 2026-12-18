import { useCallback, useEffect, useState } from 'react';
import { playlistArt, type Playlist, type Track } from '@ump/core';
import { backend } from '../backend';
import { useAppData } from '../AppData';
import { usePlayer } from '../player/PlayerContext';
import { PlaylistTile, SOURCE_NAME } from '../components/Cards';
import { TrackList } from '../components/TrackList';
import { ReorderList } from '../components/Reorder';
import { Artwork } from '../components/common';
import { Icon } from '../ui/icons';
import { SelectBar, useSelection } from '../components/Select';
import { shareM3U } from '../components/M3u';
import { go, href } from '../ui/router';
import { PageHead, PlayRow, formatLong, plural } from './shared';
import { ErrorNotice } from '../components/ErrorNotice';
import { SharedPanel, ShareSheet } from '../components/SharedPlaylist';

export function PlaylistPage({ id }: { id: number }) {
  const player = usePlayer();
  const { reloadPlaylists, toast, playlistVersion, libraryVersion } = useAppData();
  const [pl, setPl] = useState<Playlist | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sharing, setSharing] = useState(false);
  // Selection keys are entry positions (a song can be in a playlist twice).
  const sel = useSelection(pl ? pl.entries.map((e) => String(e.position)) : []);

  const load = useCallback(() => backend.playlist(id).then((p) => { setPl(p); setError(null); }).catch((e) => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load, playlistVersion, libraryVersion]);

  if (error) return <div className="page"><PageHead back={href.library('playlists')} /><ErrorNotice message={error} /></div>;
  if (!pl) return <div className="page"><PageHead back={href.library('playlists')} /><div className="muted pad">Loading…</div></div>;

  const playable = pl.entries.map((e) => e.track).filter((t): t is Track => t !== null);
  const ids = pl.entries.map((e) => e.trackId);
  const total = playable.reduce((s, t) => s + (t.durationSec ?? 0), 0);
  const unavailable = pl.entries.length - playable.length;
  const art = playlistArt(playable);
  const save = async (next: string[]) => { setPl(await backend.setPlaylistEntries(id, next)); await reloadPlaylists(); };
  const removeAt = (i: number) => save(ids.filter((_, j) => j !== i));
  // Remove several songs; Undo puts the exact earlier list back (unavailable songs keep their title/artist).
  const removePositions = async (positions: Set<string>, undo: boolean) => {
    const before = pl.entries.map((e) => ({ trackId: e.trackId, title: e.track?.title ?? e.missing?.title ?? null, artist: e.track?.artist ?? e.missing?.artist ?? null }));
    const n = positions.size;
    setBusy(true);
    try { await save(pl.entries.filter((e) => !positions.has(String(e.position))).map((e) => e.trackId)); }
    catch (e) { toast(`Couldn't update the playlist: ${(e as Error).message}`); return; }
    finally { setBusy(false); }
    toast(`Removed ${plural(n, 'song')} from ${pl.name}`, undo ? {
      label: 'Undo',
      run: () => { backend.restorePlaylistEntries(id, before).then(async (p) => { setPl(p); await reloadPlaylists(); }, (e) => toast(`Couldn't undo: ${(e as Error).message}`)); },
    } : undefined);
  };
  const removeSelected = async () => { if (sel.selected?.size) { await removePositions(sel.selected, true); sel.stop(); } };
  const removeAll = async () => {
    if (!pl.entries.length || !window.confirm(`Remove all ${plural(pl.entries.length, 'song')} from "${pl.name}"? The playlist stays, empty, and the songs stay in your library. This can't be undone.`)) return;
    await removePositions(new Set(pl.entries.map((e) => String(e.position))), false);
    sel.stop();
  };
  const playFrom = (i: number) => player.playTracks(playable, pl.entries.slice(0, i).filter((e) => e.track).length);
  const rename = async () => {
    const name = window.prompt('Rename playlist', pl.name);
    if (name?.trim()) { setPl(await backend.renamePlaylist(id, name)); await reloadPlaylists(); }
  };
  const isShared = pl.source?.service === 'shared';
  const importer = pl.source && !isShared ? (pl.source.service === 'spotify' ? backend.spotify : pl.source.service === 'soundcloud' ? backend.soundcloud : backend.youtubeAccount) : undefined;
  // Imported playlists change only when the user asks.
  const update = async () => {
    if (!pl.source || !importer) return;
    setBusy(true);
    try { await importer.updatePlaylist(id, pl.source.remoteId); await load(); await reloadPlaylists(); toast(`Updated ${pl.name} from ${SOURCE_NAME[pl.source.service]}`); }
    catch (e) { toast(`Couldn't update: ${(e as Error).message}`); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    if (!window.confirm(isShared
      ? `Leave the shared playlist "${pl.name}"? It's removed from this phone; the others keep it, with the songs you added.`
      : `Delete playlist "${pl.name}"? The songs stay in your library.`)) return;
    await backend.deletePlaylist(id); await reloadPlaylists(); toast(isShared ? `Left ${pl.name}` : `Deleted ${pl.name}`); go(href.library('playlists'));
  };

  return (
    <div className="page detail">
      <PageHead back={href.library('playlists')} actions={
        <button className={`pill small${editing ? ' accent' : ''}`} onClick={() => { sel.stop(); setEditing((e) => !e); }}>{editing ? <><Icon name="check" size={16} /> Done</> : <><Icon name="edit" size={16} /> Edit</>}</button>
      } />
      <div className="detail-hero">
        <div className="detail-art"><PlaylistTile name={pl.name} art={art} source={pl.source} /></div>
        <div className="detail-text">
          <span className="eyebrow">{pl.source ? <><Icon name={pl.source.service} size={13} /> {isShared ? 'Shared playlist' : `${SOURCE_NAME[pl.source.service]} playlist`}</> : 'Playlist'}</span>
          <h1>{pl.name}</h1>
          <span className="muted small">{[art.genre ? `Mostly ${art.genre}` : null, plural(pl.entries.length, 'song'), total ? formatLong(total) : null, unavailable ? `${unavailable} unavailable` : null].filter(Boolean).join(' · ')}</span>
        </div>
      </div>
      {isShared && <SharedPanel playlistId={id} name={pl.name} onSynced={load} />}
      <ShareSheet open={sharing} playlistId={id} name={pl.name} onClose={() => setSharing(false)} onShared={() => { void load(); void reloadPlaylists(); }} />
      {editing ? (
        <>
          <div className="row-gap">
            <button className="pill" onClick={rename}><Icon name="edit" size={16} /> Rename</button>
            <button className="pill" onClick={() => void shareM3U(playable.map((t) => t.id), pl.name, toast)}><Icon name="listPlus" size={16} /> Export as M3U</button>
            {!pl.source && backend.shared?.available && <button className="pill" onClick={() => setSharing(true)}><Icon name="shared" size={16} /> Share with others</button>}
            <button className="pill danger" onClick={remove}><Icon name="trash" size={16} /> {isShared ? 'Leave shared playlist' : 'Delete playlist'}</button>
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
          {sel.selected
            ? <SelectBar sel={sel} noun="songs" action="Remove" icon="close" busy={busy} onAction={() => void removeSelected()} />
            : <PlayRow tracks={playable} title={pl.name} subtitle={plural(playable.length, 'song')} extra={<>
              {pl.source && importer && <button className="pill" disabled={busy} onClick={() => void update()}><Icon name="refresh" size={18} className={busy ? 'spin' : ''} /> Update from {SOURCE_NAME[pl.source.service]}</button>}
              {pl.entries.length > 0 && <>
                <button className="pill" onClick={sel.start}><Icon name="check" size={18} /> Select</button>
                <button className="pill danger" disabled={busy} onClick={() => void removeAll()}>Remove all</button>
              </>}
            </>} />}
          <TrackList
            items={pl.entries.map((e) => ({ key: String(e.position), track: e.track, placeholder: e.missing ?? undefined }))}
            onPlay={playFrom}
            selected={sel.selected ?? undefined}
            onToggleSelect={sel.toggle}
            menuExtra={(_it, i) => [{ label: 'Remove from this playlist', icon: 'close', run: () => removeAt(i) }]}
            empty={<>This playlist is empty.<br />Add songs from anywhere with <Icon name="more" size={16} /> › Add to playlist.</>}
          />
        </>
      )}
    </div>
  );
}

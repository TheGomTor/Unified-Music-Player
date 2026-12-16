import { useCallback, useEffect, useState } from 'react';
import type { SmartDetail } from '@ump/core';
import { backend } from '../backend';
import { useAppData } from '../AppData';
import { usePlayer } from '../player/PlayerContext';
import { PlaylistTile } from '../components/Cards';
import { TrackList } from '../components/TrackList';
import { SmartEditor } from '../components/SmartEditor';
import { shareM3U } from '../components/M3u';
import { Icon } from '../ui/icons';
import { go, href } from '../ui/router';
import { PageHead, PlayRow, formatLong, plural } from './shared';
import { ErrorNotice } from '../components/ErrorNotice';

const EMPTY_HINT: Record<string, string> = {
  mostPlayed: 'Songs show up here once you\'ve played them.',
  notLately: 'Songs you played over 60 days ago show up here.',
  recentlyAdded: 'Songs added in the last 30 days show up here.',
  topRated: 'Give songs 4 or 5 stars in Now Playing or the song menu and they show up here.',
};

/** A smart playlist: its songs right now (worked out from its rules every time), with Edit and Delete. */
export function SmartPlaylistPage({ id }: { id: string }) {
  const player = usePlayer();
  const { reloadPlaylists, toast, playlistVersion, libraryVersion } = useAppData();
  const [d, setD] = useState<SmartDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  const load = useCallback(() => backend.smartPlaylist(id).then((x) => { setD(x); setError(null); }).catch((e) => setError(e.message)), [id]);
  useEffect(() => { void load(); }, [load, playlistVersion, libraryVersion]);

  const back = href.library('playlists');
  if (error) return <div className="page"><PageHead back={back} /><ErrorNotice message={error} /></div>;
  if (!d) return <div className="page"><PageHead back={back} /><div className="muted pad">Loading…</div></div>;

  const { playlist: def, summary, tracks } = d;
  const total = tracks.reduce((s, t) => s + (t.durationSec ?? 0), 0);
  const remove = async () => {
    if (!window.confirm(`Delete smart playlist "${def.name}"? Only its rules go; the songs stay in your library.`)) return;
    try { await backend.deleteSmartPlaylist(id); } catch (e) { toast(`Couldn't delete: ${(e as Error).message}`); return; }
    await reloadPlaylists(); toast(`Deleted ${def.name}`); go(back);
  };

  return (
    <div className="page detail">
      <PageHead back={back} actions={
        <button className="pill small" onClick={() => setEditing(true)}><Icon name="edit" size={16} /> Edit</button>
      } />
      <div className="detail-hero">
        <div className="detail-art"><PlaylistTile name={def.name} art={summary.art} smart /></div>
        <div className="detail-text">
          <span className="eyebrow"><Icon name="sparkle" size={13} /> Smart playlist</span>
          <h1>{def.name}</h1>
          <span className="muted small">{summary.description}</span>
          <span className="muted small">{[plural(tracks.length, 'song'), total ? formatLong(total) : null].filter(Boolean).join(' · ')}</span>
        </div>
      </div>
      <PlayRow tracks={tracks} title={def.name} subtitle={plural(tracks.length, 'song')} extra={
        <>
          {tracks.length > 0 && <button className="pill" onClick={() => void shareM3U(tracks.map((t) => t.id), def.name, toast)}><Icon name="listPlus" size={16} /> Export M3U</button>}
          <button className="pill danger" onClick={() => void remove()}><Icon name="trash" size={16} /> Delete</button>
        </>
      } />
      <TrackList
        items={tracks.map((t) => ({ key: t.id, track: t }))}
        onPlay={(i) => player.playTracks(tracks, i)}
        empty={<>No songs match these rules yet.{def.builtIn && EMPTY_HINT[def.builtIn] ? <><br />{EMPTY_HINT[def.builtIn]}</> : null}</>}
      />
      <SmartEditor open={editing} initial={def} onClose={() => setEditing(false)}
        onSaved={() => { setEditing(false); void load(); void reloadPlaylists(); toast('Smart playlist saved'); }} />
    </div>
  );
}

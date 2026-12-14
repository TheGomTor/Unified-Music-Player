import { useState } from 'react';
import { Fold } from '../components/Fold';
import type { Track } from '@ump/core';
import { backend } from '../backend';
import { useAppData } from '../AppData';
import { usePlayer } from '../player/PlayerContext';
import { LinkRow } from '../components/Cards';
import { TrackList } from '../components/TrackList';
import { Artwork } from '../components/common';
import { Icon } from '../ui/icons';
import { href } from '../ui/router';
import { PageHead, plural, useLoad } from './shared';

/** One folder: its sub-folders, then the songs directly in it; Play / Shuffle take the whole folder. */
function FolderView({ path, embedded }: { path: string; embedded?: boolean }) {
  const player = usePlayer();
  const { libraryVersion, toast } = useAppData();
  const { data, error } = useLoad((signal) => backend.folder(path, signal), [path, libraryVersion]);
  const play = async (shuffle: boolean) => {
    if (!data) return;
    try {
      const all: Track[] = await backend.folderTracks(data.path);
      if (!all.length) return;
      player.setShuffle(shuffle);
      player.playTracks(all, shuffle ? Math.floor(Math.random() * all.length) : 0);
    } catch (e) { toast(`Couldn't play the folder: ${(e as Error).message}`); }
  };
  if (error) return <div className="notice error">{error}</div>;
  if (!data) return <div className="muted pad">Loading…</div>;
  if (!data.totalTracks) return <div className="empty">{embedded ? 'No music files found. Folders list the songs on this device.' : 'This folder has no songs.'}</div>;
  const tracks = data.tracks;
  return (
    <>
      {!embedded && <PageHead back={data.parent === null || data.parent === '' ? href.library('folders') : href.folder(data.parent)} />}
      <div className="folder-head">
        {data.path && <div className="folder-crumbs muted small">{data.path.split('/').slice(0, -1).join(' › ')}</div>}
        <h1 className={embedded ? 'h2' : undefined}>{data.name || 'All folders'}</h1>
        <span className="muted small">{plural(data.totalTracks, 'song')}{data.folders.length ? ` · ${plural(data.folders.length, 'folder')}` : ''}</span>
      </div>
      <div className="play-row">
        <button className="play-btn lg accent" onClick={() => play(false)} aria-label={`Play ${data.name || 'all folders'}`}><Icon name="play" size={28} /></button>
        <button className="pill" onClick={() => play(true)}><Icon name="shuffle" size={18} /> Shuffle</button>
      </div>
      {data.folders.length > 0 && (
        <div className="list">
          {data.folders.map((f) => (
            <LinkRow key={f.path} to={href.folder(f.path)}
              art={<span className="folder-art"><Artwork track={f.cover} size={48} /><Icon name="folder" size={18} className="folder-badge" /></span>}
              title={f.name} sub={plural(f.trackCount, 'song')} />
          ))}
        </div>
      )}
      {tracks.length > 0 && (
        <section>
          {data.folders.length > 0 && <div className="shelf-head"><h2>Songs here</h2></div>}
          <TrackList items={tracks.map((t) => ({ key: t.id, track: t }))} onPlay={(i) => player.playTracks(tracks, i)} />
        </section>
      )}
    </>
  );
}

/** Library › Folders: the top level. */
export function FoldersTab() {
  return <FolderView path="" embedded />;
}

/** `#/folder/<path>` */
export function FolderPage({ path }: { path: string }) {
  return <div className="page detail folder-page"><FolderView path={path} /></div>;
}

/** Settings › Music folders: switch folders off (WhatsApp voice notes, ringtones…); their songs disappear from the app. */
export function MusicFoldersCard() {
  const { libraryVersion, reloadLibrary, toast } = useAppData();
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState(false);
  const { data, error } = useLoad(() => backend.musicFolders(), [libraryVersion]);
  const set = async (path: string, off: boolean) => {
    setBusy(true);
    try {
      await backend.setFolderExcluded(path, off);
      await reloadLibrary();
      toast(off ? `Songs in ${path} are hidden` : `Songs in ${path} are back`);
    } catch (e) { toast(`Couldn't change the folder: ${(e as Error).message}`); }
    finally { setBusy(false); }
  };
  if (error || !data || !data.folders.length) return null;
  const SHOWN = 12;
  const list = all ? data.folders : data.folders.slice(0, SHOWN);
  const hidden = data.folders.filter((f) => f.excluded).length;
  return (
    <Fold id="folders" title="Music folders" status={hidden ? `${plural(hidden, 'folder')} hidden` : 'All shown'}>
      <p className="muted small">Switch a folder off to hide its songs from the library, search, browsing and radio (e.g. voice notes or ringtones). Nothing is deleted, and switching it on brings them back. Folders inside a switched-off folder are off too.</p>
      <div className="folder-switches">
        {list.map((f) => (
          <label key={f.path} className="snd-switch">
            <span><span className="snd-label">{f.path}</span><span className="snd-hint">{plural(f.trackCount, 'song')}{f.excluded ? ' · hidden' : ''}</span></span>
            <input type="checkbox" role="switch" aria-label={`${f.path} on`} checked={!f.excluded} disabled={busy} onChange={(e) => set(f.path, !e.target.checked)} />
          </label>
        ))}
      </div>
      {data.folders.length > SHOWN && <div className="actions-row"><button className="pill" onClick={() => setAll((a) => !a)}>{all ? 'Show fewer' : `Show all ${data.folders.length}`}</button></div>}
    </Fold>
  );
}

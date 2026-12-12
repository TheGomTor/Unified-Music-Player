import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import type { Track } from '@ump/core';
import { backend } from '../backend';
import { useAppData } from '../AppData';
import { usePlayer } from '../player/PlayerContext';
import { Artwork } from '../components/common';
import { albumArtistOf } from '@ump/core';
import { Icon, type IconName } from './icons';
import { Sheet } from './Sheet';
import { useBackLayer } from './layers';
import { go, href } from './router';

/** One extra entry for a song menu (e.g. "Remove from this playlist"). */
export interface MenuAction { label: string; icon: IconName; danger?: boolean; run: () => void | Promise<void> }

export interface TrackMenuRequest {
  tracks: Track[];
  /** Heading for multi-song menus, e.g. an album or playlist name. */
  title?: string;
  subtitle?: string;
  extra?: MenuAction[];
  /** Offer "Remove from library" (off for "everything in this list" menus by default). */
  allowRemove?: boolean;
}

const Ctx = createContext<(r: TrackMenuRequest) => void>(() => {});

/** Open the song action sheet from anywhere (⋯ buttons, long-press, right-click). */
export const useTrackMenu = () => useContext(Ctx);

export function TrackMenuProvider({ children }: { children: ReactNode }) {
  const [req, setReq] = useState<TrackMenuRequest | null>(null);
  const [mode, setMode] = useState<'main' | 'playlists'>('main');
  const close = useCallback(() => { setReq(null); setMode('main'); }, []);
  const dismiss = useBackLayer(req !== null, close);
  const open = useCallback((r: TrackMenuRequest) => { setMode('main'); setReq(r); }, []);
  return (
    <Ctx.Provider value={open}>
      {children}
      <Sheet open={req !== null} onDismiss={() => dismiss()} label="Song actions">
        {req && <MenuBody req={req} mode={mode} setMode={setMode} dismiss={dismiss} />}
      </Sheet>
    </Ctx.Provider>
  );
}

function MenuBody({ req, mode, setMode, dismiss }: { req: TrackMenuRequest; mode: 'main' | 'playlists'; setMode: (m: 'main' | 'playlists') => void; dismiss: (then?: () => void) => void }) {
  const player = usePlayer();
  const { playlists, reloadPlaylists, reloadLibrary, toast } = useAppData();
  const { tracks } = req;
  const n = tracks.length;
  const one = n === 1 ? tracks[0] : null;
  const what = one ? `"${one.title}"` : `${n} songs`;
  const run = (fn: () => void | Promise<void>) => dismiss(() => { Promise.resolve(fn()).catch((e) => toast(`Something went wrong: ${(e as Error).message}`)); });

  const addTo = (id: number, name: string) => run(async () => {
    await backend.appendToPlaylist(id, tracks.map((t) => t.id)); await reloadPlaylists(); toast(`Added ${what} to ${name}`);
  });
  const addToNew = () => run(async () => {
    const name = window.prompt('New playlist name', one ? one.album : req.title ?? 'New playlist');
    if (!name?.trim()) return;
    const p = await backend.createPlaylist(name, tracks.map((t) => t.id)); await reloadPlaylists(); toast(`Created ${p.name}`);
  });
  const remove = () => run(async () => {
    if (!window.confirm(`Remove ${what} from your library?\n\nIt will also be taken out of every playlist and the queue. Rescans and syncs won't bring it back — restore it any time from Library › Removed.`)) return;
    const ids = tracks.map((t) => t.id);
    const r = await backend.removeTracks(ids);
    player.removeTracks(ids);
    await reloadLibrary();
    toast(r.removed ? `Removed ${what} — restore from Library › Removed` : 'Already removed');
  });

  const head = (
    <div className="sheet-head">
      <Artwork track={tracks[0] ?? null} size={52} />
      <div className="sheet-head-text">
        <div className="strong ellipsis">{one ? one.title : req.title ?? `${n} songs`}</div>
        <div className="muted small ellipsis">{one ? `${one.artist} · ${one.album}` : req.subtitle ?? `${n} songs`}</div>
      </div>
    </div>
  );

  if (mode === 'playlists') {
    return (
      <>
        {head}
        <div className="sheet-list">
          <Item icon="chevronLeft" label="Back" onClick={() => setMode('main')} />
          <Item icon="plus" label="New playlist…" onClick={addToNew} />
          {playlists.map((p) => <Item key={p.id} icon="note" label={p.name} hint={`${p.trackCount}`} onClick={() => addTo(p.id, p.name)} />)}
        </div>
      </>
    );
  }

  return (
    <>
      {head}
      <div className="sheet-list">
        <Item icon="playNext" label="Play next" disabled={!n} onClick={() => run(() => { player.playNext(tracks); toast(`${what} will play next`); })} />
        <Item icon="queue" label="Add to queue" disabled={!n} onClick={() => run(() => { player.enqueue(tracks); toast(`Added ${what} to the queue`); })} />
        <Item icon="listPlus" label="Add to playlist…" disabled={!n} onClick={() => setMode('playlists')} chevron />
        {one && <Item icon="disc" label="Go to album" onClick={() => run(() => go(href.album(albumArtistOf(one), one.album)))} />}
        {one && <Item icon="user" label="Go to artist" onClick={() => run(() => go(href.artist(albumArtistOf(one))))} />}
        {req.extra?.map((a) => <Item key={a.label} icon={a.icon} label={a.label} danger={a.danger} onClick={() => run(a.run)} />)}
        {(req.allowRemove ?? n === 1) && <Item icon="trash" label="Remove from library…" danger disabled={!n} onClick={remove} />}
      </div>
    </>
  );
}

function Item({ icon, label, hint, onClick, danger, disabled, chevron }: { icon: IconName; label: string; hint?: string; onClick: () => void; danger?: boolean; disabled?: boolean; chevron?: boolean }) {
  return (
    <button className={`sheet-item${danger ? ' danger' : ''}`} onClick={onClick} disabled={disabled}>
      <Icon name={icon} /><span className="grow ellipsis">{label}</span>
      {hint && <span className="muted small">{hint}</span>}
      {chevron && <Icon name="chevronRight" size={18} />}
    </button>
  );
}

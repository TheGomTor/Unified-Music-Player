import { createContext, useCallback, useContext, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { SongTags, Track } from '@ump/core';
import { backend } from '../backend';
import { useAppData } from '../AppData';
import { usePlayer } from '../player/PlayerContext';
import { Artwork } from '../components/common';
import { albumArtistOf, artistsOf, isAddedFolderSong, isRadioOrPodcast, isRadioTrack, mainArtistOf } from '@ump/core';
import { usePlayedOn, clearStationPlayed } from '../radio/onAir';
import { searchFor } from '../pages/Search';
import { Icon, type IconName } from './icons';
import { Sheet } from './Sheet';
import { canHandOff, openInYouTubeMusic, youtubeMusicSongUrl } from '../youtube/handoff';
import { useBackLayer } from './layers';
import { go, href } from './router';
import { SongStats } from '../components/Stars';
import { pickCoverImage } from './pickImage';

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

type Mode = 'main' | 'playlists' | 'edit' | 'played';

const Ctx = createContext<(r: TrackMenuRequest) => void>(() => {});

/** Open the song action sheet from anywhere (⋯ buttons, long-press, right-click). */
export const useTrackMenu = () => useContext(Ctx);

export function TrackMenuProvider({ children }: { children: ReactNode }) {
  const [req, setReq] = useState<TrackMenuRequest | null>(null);
  const [mode, setMode] = useState<Mode>('main');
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

function MenuBody({ req, mode, setMode, dismiss }: { req: TrackMenuRequest; mode: Mode; setMode: (m: Mode) => void; dismiss: (then?: () => void) => void }) {
  const player = usePlayer();
  const { playlists, reloadPlaylists, reloadLibrary, toast, isLiked, setLiked, saveTracks } = useAppData();
  const { tracks } = req;
  const n = tracks.length;
  const one = n === 1 ? tracks[0] : null;
  const what = one ? `"${one.title}"` : `${n} songs`;
  const run = (fn: () => void | Promise<void>) => dismiss(() => { Promise.resolve(fn()).catch((e) => toast(`Something went wrong: ${(e as Error).message}`)); });

  const allLiked = n > 0 && tracks.every((t) => isLiked(t.id));
  const like = () => run(async () => {
    await setLiked(tracks, !allLiked);
    toast(allLiked ? `Removed ${what} from Liked songs` : `Added ${what} to Liked songs`);
  });

  const addTo = (id: number, name: string) => run(async () => {
    await saveTracks(tracks);
    await backend.appendToPlaylist(id, tracks.map((t) => t.id)); await reloadPlaylists(); toast(`Added ${what} to ${name}`);
  });
  const addToNew = () => run(async () => {
    const name = window.prompt('New playlist name', one ? one.album : req.title ?? 'New playlist');
    if (!name?.trim()) return;
    await saveTracks(tracks);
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
  // Radio stations and podcast episodes aren't in the library: only queue actions apply.
  const outside = tracks.some((t) => isRadioOrPodcast(t));
  const stats = one && !outside ? <SongStats track={one} size={20} /> : null;

  if (mode === 'edit' && one) {
    return (
      <>
        {head}
        <EditInfo track={one} onBack={() => setMode('main')} onDone={(t, msg) => dismiss(() => {
          player.updateTrack(t);
          reloadLibrary().catch(() => {});
          toast(msg);
        })} />
      </>
    );
  }

  if (mode === 'played' && one) {
    return (
      <>
        {head}
        <PlayedOn track={one} onBack={() => setMode('main')} onSearch={(q) => run(() => { searchFor(q); go(href.search()); })} />
      </>
    );
  }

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
      {stats && <div className="sheet-stats">{stats}</div>}
      <div className="sheet-list">
        {!outside && <Item icon={allLiked ? 'heartFill' : 'heart'} label={allLiked ? 'Remove from Liked songs' : n > 1 ? 'Like all' : 'Like'} disabled={!n} onClick={like} />}
        <Item icon="playNext" label="Play next" disabled={!n} onClick={() => run(() => { player.playNext(tracks); toast(`${what} will play next`); })} />
        <Item icon="queue" label="Add to queue" disabled={!n} onClick={() => run(() => { player.enqueue(tracks); toast(`Added ${what} to the queue`); })} />
        {!outside && <Item icon="listPlus" label="Add to playlist…" disabled={!n} onClick={() => setMode('playlists')} chevron />}
        {one?.kind === 'local' && !isAddedFolderSong(one.sourceId) && <Item icon="edit" label="Edit info…" onClick={() => setMode('edit')} chevron />}
        {canHandOff(one) && <Item icon="youtube" label="Open in YouTube Music" onClick={() => run(async () => {
          if (player.getSnapshot().current?.id === one.id) player.pause();
          if (!(await openInYouTubeMusic(youtubeMusicSongUrl(one.sourceId)))) toast('Could not open YouTube Music');
        })} />}
        {one && !outside && <Item icon="disc" label="Go to album" onClick={() => run(() => go(href.album(albumArtistOf(one), one.album)))} />}
        {one && !outside && (() => {
          const names = artistsOf(one);
          return names.length > 1
            ? names.map((name) => <Item key={name} icon="user" label={`Go to ${name}`} onClick={() => run(() => go(href.artist(name)))} />)
            : <Item icon="user" label="Go to artist" onClick={() => run(() => go(href.artist(mainArtistOf(one))))} />;
        })()}
        {one && isRadioTrack(one) && <Item icon="queue" label="Played on this station" onClick={() => setMode('played')} chevron />}
        {one && outside && one.url && <Item icon="copy" label="Copy stream address" onClick={() => run(async () => {
          try { await navigator.clipboard.writeText(one.url!); toast('Copied the stream address'); }
          catch { toast(`Couldn't copy: ${one.url}`); }
        })} />}
        {req.extra?.map((a) => <Item key={a.label} icon={a.icon} label={a.label} danger={a.danger} onClick={() => run(a.run)} />)}
        {!outside && (req.allowRemove ?? n === 1) && <Item icon="trash" label="Remove from library…" danger disabled={!n} onClick={remove} />}
      </div>
    </>
  );
}

/** Edit a local song's title/artist/album; the change is written into the music file itself. */
function EditInfo({ track, onBack, onDone }: { track: Track; onBack: () => void; onDone: (t: Track, msg: string) => void }) {
  const [info, setInfo] = useState<{ editable: boolean; original: SongTags | null; cover?: { editable: boolean; changed: boolean } } | null>(null);
  const [tags, setTags] = useState<SongTags>({ title: track.title, artist: track.artist, album: track.album });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    backend.tagInfo(track.id).then((r) => { if (live) setInfo(r); }, (e) => { if (live) setError((e as Error).message); });
    return () => { live = false; };
  }, [track.id]);

  const act = async (fn: () => Promise<Track>, msg: string) => {
    setBusy(true); setError(null);
    try { onDone(await fn(), msg); } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    act(() => backend.editTags(track.id, tags), `Saved "${tags.title.trim()}"`);
  };
  const reset = () => {
    const o = info?.original;
    if (!o || !window.confirm(`Put back the original info?\n\n${o.title || '(no title)'} · ${o.artist || '(no artist)'} · ${o.album || '(no album)'}`)) return;
    act(() => backend.resetTags(track.id), 'Restored the original info');
  };
  const changeCover = async () => {
    const image = await pickCoverImage();
    if (!image || !backend.setSongCover) return;
    act(() => backend.setSongCover!(track.id, image), 'Changed the cover');
  };
  const resetCover = () => {
    if (!backend.resetSongCover || !window.confirm('Put back the cover this song had before?')) return;
    act(() => backend.resetSongCover!(track.id), 'Put back the original cover');
  };
  const field = (k: keyof SongTags, label: string, required = false) => (
    <label>{label}
      <input value={tags[k]} required={required} maxLength={500} disabled={busy || !info?.editable}
        autoCapitalize="words" onChange={(e) => setTags({ ...tags, [k]: e.target.value })} />
    </label>
  );
  const changed = tags.title.trim() !== track.title || tags.artist.trim() !== track.artist || tags.album.trim() !== track.album;

  return (
    <form className="fields" onSubmit={save}>
      {info?.cover?.editable && (
        <div className="cover-edit">
          <Artwork track={track} size={72} />
          <div className="cover-edit-actions">
            <button type="button" className="pill" onClick={changeCover} disabled={busy}><Icon name="edit" size={16} /> Change cover…</button>
            {info.cover.changed && <button type="button" className="pill" onClick={resetCover} disabled={busy}><Icon name="restore" size={16} /> Original cover</button>}
          </div>
        </div>
      )}
      {field('title', 'Title', true)}
      {field('artist', 'Artist')}
      {field('album', 'Album')}
      {info && !info.editable && <p className="muted small">This song's file type can't be edited.</p>}
      {info?.editable && <p className="muted small">Saved into the music file, so other apps see it too.{backend.kind === 'device' ? ' Android will ask you to allow the change.' : ''}</p>}
      {error && <p className="error small" role="alert">{error}</p>}
      <div className="actions-row">
        <button type="button" className="pill" onClick={onBack} disabled={busy}>Back</button>
        {info?.original && <button type="button" className="pill" onClick={reset} disabled={busy}><Icon name="restore" size={16} /> Reset to original</button>}
        <button type="submit" className="pill accent" disabled={busy || !info?.editable || !changed || !tags.title.trim()}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </form>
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

const ago = (at: number, now: number) => {
  const min = Math.round((now - at) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 24 * 60) return `${Math.round(min / 60)} h ago`;
  return new Date(at).toLocaleDateString();
};

/** Songs a station said were on air while it played here (newest first), each with a search for it. */
function PlayedOn({ track, onBack, onSearch }: { track: Track; onBack: () => void; onSearch: (q: string) => void }) {
  const list = usePlayedOn(track.id);
  return (
    <div className="sheet-list">
      <Item icon="chevronLeft" label="Back" onClick={onBack} />
      {list.length === 0
        ? <p className="muted small" style={{ padding: '8px 12px' }}>Nothing yet. Songs show here while the station plays, if it says what's on air.</p>
        : <div className="played-on">
          {list.map((a) => (
            <div className="played-on-row" key={`${a.at}-${a.title}`}>
              <div className="txt"><div className="ellipsis">{a.title}</div>{a.artist && <div className="muted small ellipsis">{a.artist}</div>}</div>
              <span className="when">{ago(a.at, Date.now())}</span>
              <button className="icon-btn" aria-label={`Search for ${a.title}`} onClick={() => onSearch(a.artist ? `${a.artist} ${a.title}` : a.title)}><Icon name="search" size={18} /></button>
            </div>
          ))}
        </div>}
      {list.length > 0 && <Item icon="trash" label="Clear this list" onClick={() => clearStationPlayed(track.id)} />}
    </div>
  );
}

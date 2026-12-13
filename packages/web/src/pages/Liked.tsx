import { useEffect, useMemo, useState } from 'react';
import { LikesStore, type AlbumSummary, type Track } from '@ump/core';
import { backend } from '../backend';
import { useAppData } from '../AppData';
import { usePlayer } from '../player/PlayerContext';
import { AlbumCard, LinkRow } from '../components/Cards';
import { TrackList } from '../components/TrackList';
import { Icon } from '../ui/icons';
import { href } from '../ui/router';
import { useBackLayer } from '../ui/layers';
import { PageHead, PlayRow, formatLong, plural, useLoad } from './shared';

function LikedTile({ size = 56 }: { size?: number }) {
  return <span className="pl-tile liked" style={{ width: size, height: size }}><Icon name="heartFill" size={Math.round(size * 0.45)} /></span>;
}

/** Library › Liked: the Liked songs list plus liked albums from every source. */
export function LikedTab() {
  const { likes, libraryVersion } = useAppData();
  const { data } = useLoad((signal) => backend.albums({ limit: 100000 }, signal), [libraryVersion]);
  const albums = useMemo((): AlbumSummary[] => {
    const byKey = new Map((data?.albums ?? []).map((a) => [LikesStore.albumKey(a.album, a.artist), a]));
    // A liked album whose songs are all gone (removed, source offline) isn't shown until they're back.
    return likes.albums.flatMap((l) => byKey.get(l.key) ?? []);
  }, [likes.albums, data]);
  return (
    <>
      <div className="list">
        <LinkRow to={href.liked()} art={<LikedTile />} title="Liked songs" sub={plural(likes.tracks.length, 'song')} />
      </div>
      <h2 className="section-title">Liked albums</h2>
      {albums.length
        ? <div className="grid">{albums.map((a) => <AlbumCard key={a.key} a={a} />)}</div>
        : <div className="empty">Tap <Icon name="heart" size={16} /> on an album to keep it here.</div>}
    </>
  );
}

export function LikedSongsPage() {
  const player = usePlayer();
  const { libraryVersion, likes, unlikeSongs } = useAppData();
  const { data, error } = useLoad(() => backend.likedSongs(), [libraryVersion, likes]);
  const entries = data?.entries ?? [];
  const playable = entries.map((e) => e.track).filter((t): t is Track => t !== null);
  const total = playable.reduce((s, t) => s + (t.durationSec ?? 0), 0);
  // Selection mode: null = off. Android back leaves it.
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const stopSelecting = useBackLayer(selected !== null, () => setSelected(null));
  const [busy, setBusy] = useState(false);
  // Songs that stopped being liked (elsewhere, or by an unlike) drop out of the selection.
  useEffect(() => {
    setSelected((sel) => {
      if (!sel) return sel;
      const ids = new Set(entries.map((e) => e.trackId));
      const kept = [...sel].filter((id) => ids.has(id));
      return kept.length === sel.size ? sel : new Set(kept);
    });
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = (id: string) => setSelected((sel) => {
    const next = new Set(sel ?? []);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const allTicked = selected !== null && entries.length > 0 && selected.size === entries.length;
  const run = async (ids: string[], undo: boolean) => {
    setBusy(true);
    try { await unlikeSongs(ids, { undo }); } finally { setBusy(false); }
  };
  const unlikeSelected = async () => {
    if (!selected?.size) return;
    await run([...selected], true);
    stopSelecting();
  };
  const unlikeAll = async () => {
    const n = entries.length;
    if (!n || !window.confirm(`Unlike all ${plural(n, 'song')}? They stay in your library; only the hearts are removed. This can't be undone.`)) return;
    await run(entries.map((e) => e.trackId), false);
    if (selected) stopSelecting();
  };

  return (
    <div className={`page detail${selected ? ' selecting' : ''}`}>
      <PageHead back={href.library('liked')} />
      <div className="detail-hero">
        <div className="detail-art"><LikedTile size={160} /></div>
        <div className="detail-text">
          <span className="eyebrow">Playlist</span>
          <h1>Liked songs</h1>
          <span className="muted small">{[plural(entries.length, 'song'), total ? formatLong(total) : null].filter(Boolean).join(' · ')}</span>
        </div>
      </div>
      {error && <div className="notice error">{error}</div>}
      {selected ? (
        <div className="select-bar" role="toolbar" aria-label="Selected songs">
          <button className="icon-btn" aria-label="Cancel selecting" onClick={() => stopSelecting()}><Icon name="close" /></button>
          <span className="select-count">{selected.size ? `${selected.size} selected` : 'Tap songs to select'}</span>
          <button className="pill small" onClick={() => setSelected(allTicked ? new Set() : new Set(entries.map((e) => e.trackId)))}>{allTicked ? 'Select none' : 'Select all'}</button>
          <button className="pill small accent" disabled={!selected.size || busy} onClick={() => void unlikeSelected()}>
            <Icon name="heart" size={16} /> Unlike{selected.size ? ` (${selected.size})` : ''}
          </button>
        </div>
      ) : (
        <PlayRow tracks={playable} title="Liked songs" subtitle={plural(playable.length, 'song')} extra={entries.length > 0 && <>
          <button className="pill" onClick={() => setSelected(new Set())}><Icon name="check" size={18} /> Select</button>
          <button className="pill danger" disabled={busy} onClick={() => void unlikeAll()}>Unlike all</button>
        </>} />
      )}
      {data && (
        <TrackList
          items={entries.map((e) => ({ key: e.trackId, track: e.track, placeholder: e.missing ?? undefined }))}
          onPlay={(i) => player.playTracks(playable, entries.slice(0, i).filter((e) => e.track).length)}
          selected={selected ?? undefined}
          onToggleSelect={toggle}
          empty={<>No liked songs yet.<br />Tap <Icon name="heart" size={16} /> on any song — from your phone, a server or YouTube.</>}
        />
      )}
    </div>
  );
}

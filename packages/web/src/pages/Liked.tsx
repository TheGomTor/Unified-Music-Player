import { useMemo, useState } from 'react';
import { LikesStore, type AlbumSummary, type Track } from '@ump/core';
import { backend } from '../backend';
import { useAppData } from '../AppData';
import { usePlayer } from '../player/PlayerContext';
import { AlbumCard, LinkRow } from '../components/Cards';
import { TrackList } from '../components/TrackList';
import { Icon } from '../ui/icons';
import { href } from '../ui/router';
import { SelectBar, useSelection } from '../components/Select';
import { PageHead, PlayRow, formatLong, plural, useLoad } from './shared';
import { ErrorNotice } from '../components/ErrorNotice';
import likedArt from '../assets/liked-songs.jpg';

function LikedTile({ size = 56 }: { size?: number }) {
  return <span className="pl-tile liked" style={{ width: size, height: size }}><img src={likedArt} alt="" draggable={false} /></span>;
}

/** Library › Liked: the Liked songs list plus liked albums from every source. */
export function LikedTab() {
  const { likes, libraryVersion, unlikeAlbums } = useAppData();
  const { data } = useLoad((signal) => backend.albums({ limit: 100000 }, signal), [libraryVersion]);
  const albums = useMemo((): (AlbumSummary & { likeKey: string })[] => {
    const byKey = new Map((data?.albums ?? []).map((a) => [LikesStore.albumKey(a.album, a.artist), a]));
    // A liked album whose songs are all gone (removed, source offline) isn't shown until they're back.
    return likes.albums.flatMap((l) => { const a = byKey.get(l.key); return a ? [{ ...a, likeKey: l.key }] : []; });
  }, [likes.albums, data]);
  const sel = useSelection(albums.map((a) => a.likeKey));
  const [busy, setBusy] = useState(false);
  const run = async (keys: string[], undo: boolean) => { setBusy(true); try { await unlikeAlbums(keys, { undo }); } finally { setBusy(false); } };
  const unlikeSelected = async () => { if (sel.selected?.size) { await run([...sel.selected], true); sel.stop(); } };
  const unlikeAll = async () => {
    // Every liked album, including ones not shown because their songs are unavailable.
    const n = likes.albums.length;
    if (!n || !window.confirm(`Unlike all ${plural(n, 'album')}? Their songs stay in your library; only the hearts are removed. This can't be undone.`)) return;
    await run(likes.albums.map((a) => a.key), false);
    sel.stop();
  };
  return (
    <>
      <div className="list">
        <LinkRow to={href.liked()} art={<LikedTile />} title="Liked songs" sub={plural(likes.tracks.length, 'song')} />
      </div>
      <div className="section-head">
        <h2 className="section-title">Liked albums</h2>
        {!sel.selected && likes.albums.length > 0 && (
          <div className="row-gap">
            {albums.length > 0 && <button className="pill small" onClick={sel.start}><Icon name="check" size={16} /> Select</button>}
            <button className="pill small danger" disabled={busy} onClick={() => void unlikeAll()}>Unlike all</button>
          </div>
        )}
      </div>
      {sel.selected && <SelectBar sel={sel} noun="albums" action="Unlike" icon="heart" busy={busy} onAction={() => void unlikeSelected()} />}
      {albums.length
        ? <div className="grid">{albums.map((a) => sel.selected
          ? <AlbumCard key={a.key} a={a} selected={sel.selected.has(a.likeKey)} onToggle={() => sel.toggle(a.likeKey)} />
          : <AlbumCard key={a.key} a={a} />)}</div>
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
  const sel = useSelection(entries.map((e) => e.trackId));
  const [busy, setBusy] = useState(false);
  const run = async (ids: string[], undo: boolean) => { setBusy(true); try { await unlikeSongs(ids, { undo }); } finally { setBusy(false); } };
  const unlikeSelected = async () => { if (sel.selected?.size) { await run([...sel.selected], true); sel.stop(); } };
  const unlikeAll = async () => {
    const n = entries.length;
    if (!n || !window.confirm(`Unlike all ${plural(n, 'song')}? They stay in your library; only the hearts are removed. This can't be undone.`)) return;
    await run(entries.map((e) => e.trackId), false);
    sel.stop();
  };

  return (
    <div className="page detail">
      <PageHead back={href.library('liked')} />
      <div className="detail-hero">
        <div className="detail-art"><LikedTile size={160} /></div>
        <div className="detail-text">
          <span className="eyebrow">Playlist</span>
          <h1>Liked songs</h1>
          <span className="muted small">{[plural(entries.length, 'song'), total ? formatLong(total) : null].filter(Boolean).join(' · ')}</span>
        </div>
      </div>
      {error && <ErrorNotice message={error} />}
      {sel.selected
        ? <SelectBar sel={sel} noun="songs" action="Unlike" icon="heart" busy={busy} onAction={() => void unlikeSelected()} />
        : <PlayRow tracks={playable} title="Liked songs" subtitle={plural(playable.length, 'song')} extra={entries.length > 0 && <>
          <button className="pill" onClick={sel.start}><Icon name="check" size={18} /> Select</button>
          <button className="pill danger" disabled={busy} onClick={() => void unlikeAll()}>Unlike all</button>
        </>} />}
      {data && (
        <TrackList
          items={entries.map((e) => ({ key: e.trackId, track: e.track, placeholder: e.missing ?? undefined }))}
          onPlay={(i) => player.playTracks(playable, entries.slice(0, i).filter((e) => e.track).length)}
          selected={sel.selected ?? undefined}
          onToggleSelect={sel.toggle}
          empty={<>No liked songs yet.<br />Tap <Icon name="heart" size={16} /> on any song — from your phone, a server or YouTube.</>}
        />
      )}
    </div>
  );
}

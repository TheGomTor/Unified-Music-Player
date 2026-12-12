import { useMemo } from 'react';
import { LikesStore, type AlbumSummary, type Track } from '@ump/core';
import { backend } from '../backend';
import { useAppData } from '../AppData';
import { usePlayer } from '../player/PlayerContext';
import { AlbumCard, LinkRow } from '../components/Cards';
import { TrackList } from '../components/TrackList';
import { Icon } from '../ui/icons';
import { href } from '../ui/router';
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
  const { libraryVersion, likes } = useAppData();
  const { data, error } = useLoad(() => backend.likedSongs(), [libraryVersion, likes]);
  const entries = data?.entries ?? [];
  const playable = entries.map((e) => e.track).filter((t): t is Track => t !== null);
  const total = playable.reduce((s, t) => s + (t.durationSec ?? 0), 0);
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
      {error && <div className="notice error">{error}</div>}
      <PlayRow tracks={playable} title="Liked songs" subtitle={plural(playable.length, 'song')} />
      {data && (
        <TrackList
          items={entries.map((e) => ({ key: e.trackId, track: e.track, placeholder: e.missing ?? undefined }))}
          onPlay={(i) => player.playTracks(playable, entries.slice(0, i).filter((e) => e.track).length)}
          empty={<>No liked songs yet.<br />Tap <Icon name="heart" size={16} /> on any song — from your phone, a server or YouTube.</>}
        />
      )}
    </div>
  );
}

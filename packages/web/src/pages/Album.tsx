import { useState } from 'react';
import { sortAlbumTracks, type Track } from '@ump/core';
import { backend } from '../backend';
import { useAppData } from '../AppData';
import { usePlayer } from '../player/PlayerContext';
import { TrackList } from '../components/TrackList';
import { Artwork } from '../components/common';
import { AlbumLikeButton } from '../components/Like';
import { href } from '../ui/router';
import { Icon } from '../ui/icons';
import { BatchEditSheet, canEditInFile } from '../components/BatchEdit';
import { PageHead, PlayRow, formatLong, plural, useLoad } from './shared';
import { ErrorNotice } from '../components/ErrorNotice';

export function AlbumPage({ artist, album }: { artist: string; album: string }) {
  const player = usePlayer();
  const { libraryVersion } = useAppData();
  const { data, error } = useLoad(async (signal) => {
    const p = await backend.tracks({ album, albumArtist: artist, limit: 1000 }, signal);
    // Fall back to the track artist (an album shown on an artist page via a guest track).
    const tracks = p.total ? p.tracks : (await backend.tracks({ album, artist, limit: 1000 }, signal)).tracks;
    return sortAlbumTracks(tracks);
  }, [artist, album, libraryVersion]);
  const tracks: Track[] = data ?? [];
  const year = tracks.find((t) => t.year)?.year;
  const total = tracks.reduce((s, t) => s + (t.durationSec ?? 0), 0);
  const cover = tracks.find((t) => t.hasArtwork) ?? tracks[0] ?? null;
  const [editing, setEditing] = useState(false);
  const editable = tracks.some(canEditInFile);
  // After renaming, the album lives under its new name: follow it.
  const followRename = (updated: Track[]) => {
    const t = updated[0];
    if (!t) return;
    const nextArtist = t.albumArtist || t.artist;
    if (t.album === album && nextArtist === artist) return;
    history.replaceState(null, '', href.album(nextArtist, t.album));
    dispatchEvent(new HashChangeEvent('hashchange'));
  };

  return (
    <div className="page detail">
      <PageHead back={href.library('albums')} />
      <div className="detail-hero">
        <div className="detail-art"><Artwork track={cover} size="fill" /></div>
        <div className="detail-text">
          <span className="eyebrow">Album</span>
          <h1>{album}</h1>
          <a className="detail-link" href={href.artist(artist)}>{artist}</a>
          <span className="muted small">{[year, plural(tracks.length, 'song'), total ? formatLong(total) : null].filter(Boolean).join(' · ')}</span>
        </div>
      </div>
      {error && <ErrorNotice message={error} />}
      <PlayRow tracks={tracks} title={album} subtitle={artist} extra={<>
        <AlbumLikeButton album={album} artist={artist} />
        {editable && <button className="pill" onClick={() => setEditing(true)}><Icon name="edit" size={16} /> Edit info</button>}
      </>} />
      <BatchEditSheet tracks={tracks} open={editing} onDismiss={() => setEditing(false)} onDone={followRename} />
      {data && <TrackList variant="album" items={tracks.map((t) => ({ key: t.id, track: t }))} onPlay={(i) => player.playTracks(tracks, i)} empty="This album has no songs in your library anymore." />}
    </div>
  );
}

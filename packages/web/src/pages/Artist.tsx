import type { Track } from '@ump/core';
import { backend } from '../backend';
import { useAppData } from '../AppData';
import { usePlayer } from '../player/PlayerContext';
import { AlbumCard, Shelf } from '../components/Cards';
import { TrackList } from '../components/TrackList';
import { Artwork } from '../components/common';
import { href } from '../ui/router';
import { PageHead, PlayRow, plural, useLoad } from './shared';

export function ArtistPage({ name }: { name: string }) {
  const player = usePlayer();
  const { libraryVersion } = useAppData();
  const albums = useLoad((signal) => backend.albums({ artist: name, limit: 200 }, signal), [name, libraryVersion]);
  const songs = useLoad(async (signal) => {
    const [own, guest] = await Promise.all([
      backend.tracks({ albumArtist: name, limit: 1000 }, signal),
      backend.tracks({ artist: name, limit: 1000 }, signal),
    ]);
    const seen = new Set<string>();
    return [...own.tracks, ...guest.tracks].filter((t) => !seen.has(t.id) && seen.add(t.id));
  }, [name, libraryVersion]);
  const tracks: Track[] = songs.data ?? [];
  const cover = albums.data?.albums[0]?.cover ?? tracks[0] ?? null;

  return (
    <div className="page detail">
      <PageHead back={href.library('artists')} />
      <div className="detail-hero artist">
        <div className="detail-art round"><Artwork track={cover} size="fill" className="round" /></div>
        <div className="detail-text">
          <span className="eyebrow">Artist</span>
          <h1>{name}</h1>
          <span className="muted small">{albums.data ? `${plural(albums.data.total, 'album')} · ${plural(tracks.length, 'song')}` : ' '}</span>
        </div>
      </div>
      <PlayRow tracks={tracks} title={name} subtitle="All songs" />
      {albums.data && albums.data.albums.length > 0 && (
        <Shelf title="Albums">{albums.data.albums.map((a) => <AlbumCard key={a.key} a={a} showArtist={false} />)}</Shelf>
      )}
      {tracks.length > 0 && (
        <section>
          <div className="shelf-head"><h2>Songs</h2></div>
          <TrackList items={tracks.map((t) => ({ key: t.id, track: t }))} onPlay={(i) => player.playTracks(tracks, i)} />
        </section>
      )}
      {songs.data && !tracks.length && <div className="empty">No songs by {name} in your library.</div>}
    </div>
  );
}

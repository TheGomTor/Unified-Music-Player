import type { Track } from '@ump/core';
import { backend, type SourceFilter } from '../backend';
import { useAppData } from '../AppData';
import { usePlayer } from '../player/PlayerContext';
import { AlbumCard, LinkRow, PlaylistTile, Shelf } from '../components/Cards';
import { TrackList } from '../components/TrackList';
import { Artwork } from '../components/common';
import { href } from '../ui/router';
import { PageHead, PlayRow, plural, useLoad } from './shared';
import { ErrorNotice } from '../components/ErrorNotice';

/** Up to four covers as a 2×2 mosaic (fewer: the first one), like generated playlist art. */
function Covers({ name, covers, size }: { name: string; covers: Track[]; size: number | 'fill' }) {
  return <PlaylistTile name={name} size={size} art={{ genre: null, covers }} />;
}

/** Library › Genres: every genre, a song counts under each part of its genre tag ("Rock; Pop"). */
export function GenresTab({ q, source }: { q: string; source: SourceFilter }) {
  const { libraryVersion } = useAppData();
  const { data, error } = useLoad((signal) => backend.genres({ q, source }, signal), [q, source, libraryVersion]);
  if (error) return <ErrorNotice message={error} />;
  if (!data) return <div className="muted pad">Loading…</div>;
  if (!data.genres.length) return <div className="empty">{q ? `No genres match “${q}”.` : 'No songs have a genre yet.'}</div>;
  return (
    <div className="list">
      {data.genres.map((g) => (
        <LinkRow key={g.key} to={href.genre(g.name)} art={<Covers name={g.name} covers={g.covers} size={56} />}
          title={g.name} sub={`${plural(g.albumCount, 'album')} · ${plural(g.trackCount, 'song')}`} />
      ))}
    </div>
  );
}

/** Library › Years: decades (newest first), each with its years. */
export function YearsTab({ source }: { source: SourceFilter }) {
  const { libraryVersion } = useAppData();
  const { data, error } = useLoad((signal) => backend.years({ source }, signal), [source, libraryVersion]);
  if (error) return <ErrorNotice message={error} />;
  if (!data) return <div className="muted pad">Loading…</div>;
  if (!data.decades.length) return <div className="empty">No songs have a year yet.</div>;
  return (
    <>
      {data.decades.map((d) => (
        <section key={d.decade} className="decade">
          <div className="list">
            <LinkRow to={href.years(d.decade, d.decade + 9)} art={<Covers name={`${d.decade}s`} covers={d.covers} size={56} />}
              title={`${d.decade}s`} sub={`${plural(d.albumCount, 'album')} · ${plural(d.trackCount, 'song')}`} />
            {d.years.map((y) => (
              <LinkRow key={y.year} to={href.years(y.year)} art={<Artwork track={y.cover} size={44} />}
                title={String(y.year)} sub={`${plural(y.albumCount, 'album')} · ${plural(y.trackCount, 'song')}`} />
            ))}
          </div>
        </section>
      ))}
    </>
  );
}

/** A genre or a range of years: its albums and all its songs. */
function BrowseDetail({ eyebrow, title, albumsQuery, songsQuery, back }: {
  eyebrow: string; title: string; back: string;
  albumsQuery: { genre?: string; yearFrom?: number; yearTo?: number };
  songsQuery: { genre?: string; yearFrom?: number; yearTo?: number };
}) {
  const player = usePlayer();
  const { libraryVersion } = useAppData();
  const key = JSON.stringify([albumsQuery, songsQuery]);
  const albums = useLoad((signal) => backend.albums({ ...albumsQuery, limit: 200 }, signal), [key, libraryVersion]);
  const songs = useLoad((signal) => backend.browseSongs(songsQuery, signal), [key, libraryVersion]);
  const tracks: Track[] = songs.data ?? [];
  const covers = albums.data?.albums.slice(0, 4).map((a) => a.cover) ?? [];
  return (
    <div className="page detail">
      <PageHead back={back} />
      <div className="detail-hero">
        <div className="detail-art"><Covers name={title} covers={covers} size="fill" /></div>
        <div className="detail-text">
          <span className="eyebrow">{eyebrow}</span>
          <h1>{title}</h1>
          <span className="muted small">{albums.data && songs.data ? `${plural(albums.data.total, 'album')} · ${plural(tracks.length, 'song')}` : ' '}</span>
        </div>
      </div>
      {(albums.error || songs.error) && <ErrorNotice message={albums.error || songs.error} />}
      <PlayRow tracks={tracks} title={title} subtitle="All songs" />
      {albums.data && albums.data.albums.length > 0 && (
        <Shelf title="Albums">{albums.data.albums.map((a) => <AlbumCard key={a.key} a={a} />)}</Shelf>
      )}
      {tracks.length > 0 && (
        <section>
          <div className="shelf-head"><h2>Songs</h2></div>
          <TrackList items={tracks.map((t) => ({ key: t.id, track: t }))} onPlay={(i) => player.playTracks(tracks, i)} />
        </section>
      )}
      {songs.data && !tracks.length && <div className="empty">No songs here in your library.</div>}
    </div>
  );
}

export function GenrePage({ name }: { name: string }) {
  return <BrowseDetail eyebrow="Genre" title={name} back={href.library('genres')} albumsQuery={{ genre: name }} songsQuery={{ genre: name }} />;
}

/** One year, or a decade (from–to). Albums count by their own year; songs by theirs. */
export function YearsPage({ from, to }: { from: number; to: number }) {
  const title = from === to ? String(from) : from % 10 === 0 && to === from + 9 ? `${from}s` : `${from}–${to}`;
  const q = { yearFrom: from, yearTo: to };
  return <BrowseDetail eyebrow={from === to ? 'Year' : 'Decade'} title={title} back={href.library('years')} albumsQuery={q} songsQuery={q} />;
}

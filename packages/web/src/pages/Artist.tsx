import { useState } from 'react';
import { activeYears, ownsRelease, type ArtistInfo, type DiscographyItem, type Track } from '@ump/core';
import { backend } from '../backend';
import { useAppData } from '../AppData';
import { usePlayer } from '../player/PlayerContext';
import { AlbumCard, Shelf } from '../components/Cards';
import { TrackList } from '../components/TrackList';
import { Artwork } from '../components/common';
import { go, href } from '../ui/router';
import { searchFor } from './Search';
import { SimilarMusic } from '../components/SimilarMusic';
import { PageHead, PlayRow, plural, useLoad } from './shared';

export function ArtistPage({ name }: { name: string }) {
  const player = usePlayer();
  const { libraryVersion } = useAppData();
  const albums = useLoad((signal) => backend.albums({ artist: name, limit: 200 }, signal), [name, libraryVersion]);
  // Their own songs and the ones they're featured on ("A feat. B" counts under both).
  const songs = useLoad((signal) => backend.browseSongs({ artist: name }, signal), [name, libraryVersion]);
  const about = useLoad(() => backend.artistInfo(name), [name]);
  const tracks: Track[] = songs.data ?? [];
  const cover = albums.data?.albums[0]?.cover ?? tracks[0] ?? null;
  const info = about.data?.info ?? null;
  const photo = info?.bio?.image ?? null;
  const owned = albums.data?.albums.map((a) => a.album) ?? [];

  return (
    <div className="page detail">
      <PageHead back={href.library('artists')} />
      <div className="detail-hero artist">
        <div className="detail-art round">
          {photo ? <img className="artist-photo round" src={photo} alt="" referrerPolicy="no-referrer" /> : <Artwork track={cover} size="fill" className="round" />}
        </div>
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
      {info && <About info={info} />}
      {info && info.discography.length > 0 && <Discography items={info.discography} owned={owned} artist={name} />}
      <SimilarMusic artist={name} onSearch={(q) => { searchFor(q); go(href.search()); }} />
      {about.data && !info && about.data.status === 'error' && <p className="muted small artist-note">Couldn't load artist info: {about.data.error}</p>}
    </div>
  );
}

function About({ info }: { info: ArtistInfo }) {
  const [more, setMore] = useState(false);
  const years = activeYears(info);
  const facts: [string, string][] = [];
  if (info.kind) facts.push(['Type', info.kind]);
  if (info.area) facts.push([info.kind === 'Person' ? 'From' : 'Origin', info.area]);
  if (years) facts.push([info.kind === 'Person' ? 'Life' : 'Active', years]);
  if (info.genres.length) facts.push(['Genres', info.genres.join(', ')]);
  const members = info.members.filter((m) => !m.ended);
  const former = info.members.filter((m) => m.ended);
  if (members.length) facts.push(['Members', members.map((m) => m.name).join(', ')]);
  if (former.length) facts.push(['Former members', former.map((m) => m.name).join(', ')]);
  const text = info.bio?.text ?? '';
  const long = text.length > 320;
  return (
    <section className="artist-about">
      <div className="shelf-head"><h2>About</h2></div>
      {info.bio && (
        <div className="artist-bio">
          <p className={long && !more ? 'clamped' : ''}>{text}</p>
          <div className="artist-bio-links">
            {long && <button className="link" onClick={() => setMore(!more)}>{more ? 'Show less' : 'Show more'}</button>}
            <a href={info.bio.url} target="_blank" rel="noopener noreferrer">Read more on Wikipedia</a>
          </div>
        </div>
      )}
      {facts.length > 0 && (
        <dl className="artist-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      )}
      <p className="muted small">From <a href={info.musicBrainzUrl} target="_blank" rel="noopener noreferrer">MusicBrainz</a>{info.bio ? ' and Wikipedia' : ''}.</p>
    </section>
  );
}

const TYPES: { type: DiscographyItem['type']; title: string }[] = [
  { type: 'Album', title: 'Albums' }, { type: 'EP', title: 'EPs' }, { type: 'Single', title: 'Singles' },
];

function Discography({ items, owned, artist }: { items: DiscographyItem[]; owned: string[]; artist: string }) {
  const [showSingles, setShowSingles] = useState(false);
  const find = (title: string) => { searchFor(`${artist} ${title}`); go(href.search()); };
  return (
    <section className="discography">
      <div className="shelf-head"><h2>Discography</h2></div>
      {TYPES.map(({ type, title }) => {
        const list = items.filter((d) => d.type === type);
        if (!list.length) return null;
        const shown = type === 'Single' && !showSingles ? list.slice(0, 10) : list;
        return (
          <div key={type} className="disco-group">
            <h3 className="eyebrow">{title} · {list.length}</h3>
            {shown.map((d) => {
              const have = ownsRelease(d.title, owned);
              return (
                <button key={d.id} className={`disco-row${have ? ' have' : ''}`} onClick={() => find(d.title)} title={have ? 'In your library' : 'Search for it'}>
                  <span className="disco-year">{d.year ?? '—'}</span>
                  <span className="disco-title">{d.title}</span>
                  <span className="disco-mark small">{have ? 'In your library' : 'Search'}</span>
                </button>
              );
            })}
            {type === 'Single' && list.length > 10 && (
              <button className="link" onClick={() => setShowSingles(!showSingles)}>{showSingles ? 'Show fewer' : `Show all ${list.length}`}</button>
            )}
          </div>
        );
      })}
    </section>
  );
}

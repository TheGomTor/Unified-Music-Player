import { useEffect, useRef, useState } from 'react';
import { backend } from '../backend';
import { useAppData } from '../AppData';
import { usePlayer } from '../player/PlayerContext';
import { AlbumCard, ArtistCard, Shelf } from '../components/Cards';
import { TrackList } from '../components/TrackList';
import { useDebounced } from '../components/common';
import { Icon } from '../ui/icons';
import { href } from '../ui/router';
import { PageHead, useLoad } from './shared';
import { StreamingSearch } from '../components/StreamingSearch';
import { ResultFold } from '../components/ResultFold';
import { SimilarMusic } from '../components/SimilarMusic';
import { useStreamingSetup } from '../components/useStreaming';

const RECENT_KEY = 'ump.recentSearches';
const readRecent = (): string[] => { try { return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]'); } catch { return []; } };
let lastQuery = '';
let lastSubmitted = '';
/** Opens Search on this query, already searched (also Spotify/YouTube), e.g. a song heard on the radio. */
export function searchFor(q: string) { lastQuery = q; lastSubmitted = q; }

export function Search() {
  const player = usePlayer();
  const { libraryVersion } = useAppData();
  const streaming = useStreamingSetup();
  const [query, setQuery] = useState(lastQuery);
  const [recent, setRecent] = useState<string[]>(readRecent);
  // Spotify and YouTube are searched only for what was submitted (Search key or a recent search), not while typing.
  const [submitted, setSubmitted] = useState(lastSubmitted);
  const [allSongs, setAllSongs] = useState(false);
  const q = useDebounced(query.trim(), 220);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { lastQuery = query; lastSubmitted = submitted; }, [query, submitted]);
  useEffect(() => { if (!query.trim()) setSubmitted(''); }, [query]);
  useEffect(() => { if (!query) input.current?.focus(); }, []);
  useEffect(() => setAllSongs(false), [q]);

  const songs = useLoad((signal) => (q ? backend.tracks({ q, limit: allSongs ? 200 : 6 }, signal) : Promise.resolve(null)), [q, allSongs, libraryVersion]);
  const albums = useLoad((signal) => (q ? backend.albums({ q, limit: 20 }, signal) : Promise.resolve(null)), [q, libraryVersion]);
  const artists = useLoad((signal) => (q ? backend.artists({ q, limit: 20 }, signal) : Promise.resolve(null)), [q, libraryVersion]);

  const remember = () => {
    const v = query.trim();
    if (!v) return;
    const next = [v, ...recent.filter((r) => r.toLowerCase() !== v.toLowerCase())].slice(0, 8);
    setRecent(next);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  };
  const tracks = songs.data?.tracks ?? [];
  const nothing = q && !songs.loading && !albums.loading && !artists.loading && !tracks.length && !albums.data?.total && !artists.data?.total;

  return (
    <div className="page search-page">
      <PageHead brand title="Search" />
      <form className="search-box" onSubmit={(e) => { e.preventDefault(); remember(); setSubmitted(query.trim()); input.current?.blur(); }} role="search">
        <Icon name="search" size={20} />
        <input ref={input} type="search" placeholder="Songs, artists, albums" value={query} onChange={(e) => setQuery(e.target.value)}
          aria-label="Search" enterKeyHint="search" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
        {query && <button type="button" className="icon-btn" aria-label="Clear search" onClick={() => { setQuery(''); input.current?.focus(); }}><Icon name="close" size={18} /></button>}
      </form>

      {!q && (recent.length > 0 ? (
        <section>
          <div className="shelf-head"><h2>Recent searches</h2><button className="see-all" onClick={() => { setRecent([]); localStorage.removeItem(RECENT_KEY); }}>Clear</button></div>
          <div className="chips">{recent.map((r) => <button key={r} className="chip" onClick={() => { setQuery(r); setSubmitted(r); }}><Icon name="clock" size={15} /> {r}</button>)}</div>
        </section>
      ) : <div className="empty">Find songs, artists and albums from all your sources.</div>)}

      {nothing && (streaming.youtube || streaming.spotify || streaming.tidal || streaming.soundcloud || streaming.audius || streaming.mixcloud
        ? <p className="muted small">Nothing in your library for “{q}”.</p>
        : <div className="empty">No results for “{q}”.</div>)}

      {q && (
        <ResultFold name="Your library" query={q}
          counts={[[songs.data?.total ?? 0, 'song'], [artists.data?.total ?? 0, 'artist'], [albums.data?.total ?? 0, 'album']]}>
        {tracks.length > 0 && (
          <section onClick={remember}>
            <div className="shelf-head"><h2>Songs</h2>{(songs.data?.total ?? 0) > tracks.length && <button className="see-all" onClick={() => setAllSongs(true)}>See all {songs.data!.total}</button>}</div>
            <TrackList items={tracks.map((t) => ({ key: t.id, track: t }))} onPlay={(i) => player.playTracks(tracks, i)} />
          </section>
        )}
        {artists.data && artists.data.artists.length > 0 && (
          <div onClick={remember}><Shelf title="Artists">{artists.data.artists.map((a) => <ArtistCard key={a.key} a={a} />)}</Shelf></div>
        )}
        {albums.data && albums.data.albums.length > 0 && (
          <div onClick={remember}><Shelf title="Albums" action={albums.data.total > 20 ? <a className="see-all" href={href.library('albums')}>Library</a> : undefined}>{albums.data.albums.map((a) => <AlbumCard key={a.key} a={a} />)}</Shelf></div>
        )}
        </ResultFold>
      )}
      {q && <StreamingSearch query={submitted && submitted === q ? submitted : ''} />}
      {q && submitted === q && <SimilarMusic folded artist={submitted} onSearch={(next) => { setQuery(next); setSubmitted(next); searchFor(next); input.current?.scrollIntoView({ block: 'center' }); }} />}
    </div>
  );
}

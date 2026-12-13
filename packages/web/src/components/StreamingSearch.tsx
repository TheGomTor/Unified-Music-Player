import { useEffect, useMemo, useState } from 'react';
import { youtubeToTrack, type SpotifyAlbum, type Track, type YouTubeVideo } from '@ump/core';
import { backend } from '../backend';
import { usePlayer } from '../player/PlayerContext';
import { showSpotify, useSpotifyStatus } from '../spotify/SpotifyView';
import { showYouTube } from '../youtube/YouTubeView';
import { href } from '../ui/router';
import { Shelf } from './Cards';
import { TrackList } from './TrackList';

const SONGS = 5;

interface SpotifyHits { query: string; songs: Track[]; next: number | null; albums: SpotifyAlbum[]; error: string | null }
interface YouTubeHits { query: string; songs: YouTubeVideo[]; next: string | null; error: string | null }

/** Kept outside the component so going back to Search doesn't search (and spend YouTube quota) again. */
const memory = { spotify: null as SpotifyHits | null, youtube: null as YouTubeHits | null };

/**
 * Spotify and YouTube sections of the Search page. They search only when `query` changes, which the
 * page does when you press Search (not while typing), since each YouTube search costs ~1% of the
 * daily quota. YouTube gets a song search only (albums would cost a second search); its tab can
 * search albums, and its cache means opening it with the same query costs nothing.
 */
export function StreamingSearch({ query }: { query: string }) {
  const sp = backend.spotify;
  const yt = backend.youtube;
  const spStatus = useSpotifyStatus();
  const [ytKey, setYtKey] = useState<boolean | null>(null);
  const [spotify, setSpotify] = useState(memory.spotify);
  const [youtube, setYoutube] = useState(memory.youtube);
  const [busy, setBusy] = useState({ spotify: false, youtube: false });
  useEffect(() => { void yt?.hasKey().then(setYtKey); }, [yt]);
  useEffect(() => { memory.spotify = spotify; memory.youtube = youtube; }, [spotify, youtube]);

  const spReady = Boolean(spStatus?.signedIn);
  useEffect(() => {
    if (!query || !sp || !spReady || spotify?.query === query) return;
    let live = true;
    setBusy((b) => ({ ...b, spotify: true }));
    Promise.all([sp.searchSongs(query, 0), sp.searchAlbums(query, 0)]).then(
      ([s, a]) => { if (live) setSpotify({ query, songs: s.items, next: s.next, albums: a.items, error: null }); },
      (e) => { if (live) setSpotify({ query, songs: [], next: null, albums: [], error: (e as Error).message }); },
    ).finally(() => { if (live) setBusy((b) => ({ ...b, spotify: false })); });
    return () => { live = false; };
  }, [query, sp, spReady]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!query || !yt || !ytKey || youtube?.query === query) return;
    let live = true;
    setBusy((b) => ({ ...b, youtube: true }));
    yt.search(query).then(
      (p) => { if (live) setYoutube({ query, songs: p.items, next: p.nextPageToken, error: null }); },
      (e) => { if (live) setYoutube({ query, songs: [], next: null, error: (e as Error).message }); },
    ).finally(() => { if (live) setBusy((b) => ({ ...b, youtube: false })); });
    return () => { live = false; };
  }, [query, yt, ytKey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!sp && !yt) return null;
  if (!query) {
    return <p className="muted small pad">Press Search to also search {[sp && 'Spotify', yt && 'YouTube'].filter(Boolean).join(' and ')}.</p>;
  }
  return (
    <>
      {sp && <SpotifySection query={query} ready={spReady} known={spStatus !== null} hits={spotify?.query === query ? spotify : null} busy={busy.spotify} />}
      {yt && <YouTubeSection query={query} ready={ytKey === true} known={ytKey !== null} hits={youtube?.query === query ? youtube : null} busy={busy.youtube} />}
    </>
  );
}

function Head({ title, onAll }: { title: string; onAll?: () => void }) {
  return <div className="shelf-head"><h2>{title}</h2>{onAll && <button className="see-all" onClick={onAll}>See all</button>}</div>;
}

function SpotifySection({ query, ready, known, hits, busy }: { query: string; ready: boolean; known: boolean; hits: SpotifyHits | null; busy: boolean }) {
  const player = usePlayer();
  const open = (album?: SpotifyAlbum) => {
    if (hits) showSpotify({ query, songs: { items: hits.songs, next: hits.next }, album });
    location.hash = href.spotify();
  };
  const songs = hits?.songs.slice(0, SONGS) ?? [];
  return (
    <section className="stream-results" aria-label="Spotify results">
      <Head title="Spotify" onAll={hits && hits.songs.length > SONGS ? () => open() : undefined} />
      {known && !ready && <p className="muted small">Connect Spotify in <a href="#/settings">⚙ Settings</a> to search it here.</p>}
      {busy && <p className="muted small">Searching Spotify…</p>}
      {hits?.error && <div className="notice error">{hits.error}</div>}
      {hits && !hits.error && !hits.songs.length && !hits.albums.length && <p className="muted small">No Spotify results for “{query}”.</p>}
      {songs.length > 0 && <TrackList showLike items={songs.map((t) => ({ key: t.id, track: t }))} onPlay={(i) => player.playTracks(hits!.songs, i)} />}
      {hits && hits.albums.length > 0 && (
        <Shelf title="Spotify albums">
          {hits.albums.map((a) => (
            <button key={a.id} className="card" onClick={() => open(a)}>
              {a.artworkUrl ? <img className="art-fill" src={a.artworkUrl} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="art-fill" />}
              <span className="card-title ellipsis">{a.title}</span>
              <span className="card-sub ellipsis">{[a.artist, a.year].filter(Boolean).join(' · ')}</span>
            </button>
          ))}
        </Shelf>
      )}
    </section>
  );
}

function YouTubeSection({ query, ready, known, hits, busy }: { query: string; ready: boolean; known: boolean; hits: YouTubeHits | null; busy: boolean }) {
  const player = usePlayer();
  const tracks = useMemo(() => hits?.songs.map((v) => youtubeToTrack(v)) ?? [], [hits]);
  const open = () => {
    if (hits) showYouTube({ query, songs: { items: hits.songs, next: hits.next } });
    location.hash = href.youtube();
  };
  const shown = tracks.slice(0, SONGS);
  return (
    <section className="stream-results" aria-label="YouTube results">
      <Head title="YouTube" onAll={hits && tracks.length ? () => open() : undefined} />
      {known && !ready && <p className="muted small">Add your YouTube API key in <a href="#/settings">⚙ Settings</a> to search it here.</p>}
      {busy && <p className="muted small">Searching YouTube…</p>}
      {hits?.error && <div className="notice error">{hits.error}</div>}
      {hits && !hits.error && !tracks.length && <p className="muted small">No YouTube results for “{query}”.</p>}
      {shown.length > 0 && <TrackList showLike items={shown.map((t) => ({ key: t.id, track: t }))} onPlay={(i) => player.playTracks(tracks, i)} />}
    </section>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { youtubeToTrack, type SoundCloudPlaylist, type AudiusPlaylist, type MixcloudUser, type SpotifyAlbum, type TidalAlbum, type Track, type YouTubeAlbum, type YouTubeVideo } from '@ump/core';
import { backend } from '../backend';
import { usePlayer } from '../player/PlayerContext';
import { showSpotify } from '../spotify/SpotifyView';
import { showTidal } from '../tidal/TidalView';
import { useStreamingSetup } from './useStreaming';
import { showYouTube } from '../youtube/YouTubeView';
import { showSoundCloud, SoundCloudPlaylistCard } from '../soundcloud/SoundCloudView';
import { showAudius, AudiusPlaylistCard } from '../audius/AudiusView';
import { showMixcloud, MixcloudDjCard } from '../mixcloud/MixcloudView';
import { href } from '../ui/router';
import { Shelf } from './Cards';
import { TrackList } from './TrackList';
import { logError } from '../log/errorLog';

const SONGS = 5;

interface SpotifyHits { query: string; songs: Track[]; next: number | null; albums: SpotifyAlbum[]; error: string | null }
interface TidalHits { query: string; songs: Track[]; next: string | null; albums: TidalAlbum[]; error: string | null }
interface YouTubeHits {
  query: string; songs: YouTubeVideo[]; next: string | null;
  albums: YouTubeAlbum[]; albumsNext: string | null; error: string | null;
}

/** Kept outside the component so going back to Search doesn't search (and spend YouTube quota) again. */
interface SoundCloudHits { query: string; songs: Track[]; next: number | null; playlists: SoundCloudPlaylist[]; playlistsNext: number | null; error: string | null }
interface MixcloudHits { query: string; mixes: Track[]; next: number | null; djs: MixcloudUser[]; djsNext: number | null; error: string | null }
interface AudiusHits { query: string; songs: Track[]; next: number | null; playlists: AudiusPlaylist[]; playlistsNext: number | null; error: string | null }
const memory = { spotify: null as SpotifyHits | null, youtube: null as YouTubeHits | null, tidal: null as TidalHits | null, soundcloud: null as SoundCloudHits | null, audius: null as AudiusHits | null, mixcloud: null as MixcloudHits | null };

/**
 * Spotify, TIDAL and YouTube sections of the Search page. They search only when `query` changes, which the
 * page does when you press Search (not while typing), since each YouTube search costs ~1% of the
 * daily quota (songs + albums: ~2%). "See all" and album cards open the YouTube tab on these
 * results, so nothing is searched again.
 */
export function StreamingSearch({ query }: { query: string }) {
  const sp = backend.spotify;
  const yt = backend.youtube;
  const td = backend.tidal;
  const on = useStreamingSetup();
  const [tidal, setTidal] = useState(memory.tidal);
  const [tdBusy, setTdBusy] = useState(false);
  useEffect(() => { memory.tidal = tidal; }, [tidal]);
  const tdReady = on.tidal;
  useEffect(() => {
    if (!query || !td || !tdReady || tidal?.query === query) return;
    let live = true;
    setTdBusy(true);
    // Songs show as soon as they arrive; albums join them when they come.
    const albums = td.searchAlbums(query).catch(() => null);
    td.searchSongs(query).then(
      (s) => {
        if (!live) return;
        setTidal({ query, songs: s.items, next: s.next, albums: [], error: null });
        setTdBusy(false);
        void albums.then((a) => { if (live && a) setTidal((cur) => cur && cur.query === query ? { ...cur, albums: a.items } : cur); });
      },
      (e) => { logError('tidal', `Search failed: ${(e as Error).message}`); if (live) { setTidal({ query, songs: [], next: null, albums: [], error: (e as Error).message }); setTdBusy(false); } },
    );
    return () => { live = false; };
  }, [query, td, tdReady]); // eslint-disable-line react-hooks/exhaustive-deps

  const sc = backend.soundcloud;
  const [soundcloud, setSoundcloud] = useState(memory.soundcloud);
  const [scBusy, setScBusy] = useState(false);
  useEffect(() => { memory.soundcloud = soundcloud; }, [soundcloud]);
  const scReady = on.soundcloud;
  useEffect(() => {
    if (!query || !sc || !scReady || soundcloud?.query === query) return;
    let live = true;
    setScBusy(true);
    Promise.all([sc.searchTracks(query), sc.searchPlaylists(query).catch(() => null)]).then(
      ([s, p]) => { if (live) setSoundcloud({ query, songs: s.items, next: s.next, playlists: p?.items ?? [], playlistsNext: p?.next ?? null, error: null }); },
      (e) => { logError('soundcloud', `Search failed: ${(e as Error).message}`); if (live) setSoundcloud({ query, songs: [], next: null, playlists: [], playlistsNext: null, error: (e as Error).message }); },
    ).finally(() => { if (live) setScBusy(false); });
    return () => { live = false; };
  }, [query, sc, scReady]); // eslint-disable-line react-hooks/exhaustive-deps

  const au = backend.audius;
  const [audius, setAudius] = useState(memory.audius);
  const [auBusy, setAuBusy] = useState(false);
  useEffect(() => { memory.audius = audius; }, [audius]);
  const auReady = on.audius;
  useEffect(() => {
    if (!query || !au || !auReady || audius?.query === query) return;
    let live = true;
    setAuBusy(true);
    Promise.all([au.searchTracks(query), au.searchPlaylists(query).catch(() => null)]).then(
      ([s, p]) => { if (live) setAudius({ query, songs: s.items, next: s.next, playlists: p?.items ?? [], playlistsNext: p?.next ?? null, error: null }); },
      (e) => { logError('audius', `Search failed: ${(e as Error).message}`); if (live) setAudius({ query, songs: [], next: null, playlists: [], playlistsNext: null, error: (e as Error).message }); },
    ).finally(() => { if (live) setAuBusy(false); });
    return () => { live = false; };
  }, [query, au, auReady]); // eslint-disable-line react-hooks/exhaustive-deps

  const mc = backend.mixcloud;
  const [mixcloud, setMixcloud] = useState(memory.mixcloud);
  const [mcBusy, setMcBusy] = useState(false);
  useEffect(() => { memory.mixcloud = mixcloud; }, [mixcloud]);
  const mcReady = on.mixcloud;
  useEffect(() => {
    if (!query || !mc || !mcReady || mixcloud?.query === query) return;
    let live = true;
    setMcBusy(true);
    Promise.all([mc.searchMixes(query), mc.searchUsers(query).catch(() => null)]).then(
      ([m, u]) => { if (live) setMixcloud({ query, mixes: m.items, next: m.next, djs: u?.items ?? [], djsNext: u?.next ?? null, error: null }); },
      (e) => { logError('mixcloud', `Search failed: ${(e as Error).message}`); if (live) setMixcloud({ query, mixes: [], next: null, djs: [], djsNext: null, error: (e as Error).message }); },
    ).finally(() => { if (live) setMcBusy(false); });
    return () => { live = false; };
  }, [query, mc, mcReady]); // eslint-disable-line react-hooks/exhaustive-deps

  const [spotify, setSpotify] = useState(memory.spotify);
  const [youtube, setYoutube] = useState(memory.youtube);
  const [busy, setBusy] = useState({ spotify: false, youtube: false });
  useEffect(() => { memory.spotify = spotify; memory.youtube = youtube; }, [spotify, youtube]);

  const spReady = on.spotify;
  const ytKey = on.youtube;
  useEffect(() => {
    if (!query || !sp || !spReady || spotify?.query === query) return;
    let live = true;
    setBusy((b) => ({ ...b, spotify: true }));
    Promise.all([sp.searchSongs(query, 0), sp.searchAlbums(query, 0)]).then(
      ([s, a]) => { if (live) setSpotify({ query, songs: s.items, next: s.next, albums: a.items, error: null }); },
      (e) => { logError('spotify', `Search failed: ${(e as Error).message}`); if (live) setSpotify({ query, songs: [], next: null, albums: [], error: (e as Error).message }); },
    ).finally(() => { if (live) setBusy((b) => ({ ...b, spotify: false })); });
    return () => { live = false; };
  }, [query, sp, spReady]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!query || !yt || !ytKey || youtube?.query === query) return;
    let live = true;
    setBusy((b) => ({ ...b, youtube: true }));
    // Albums failing (e.g. quota) still shows the songs.
    Promise.all([yt.search(query), yt.searchAlbums(query).catch(() => null)]).then(
      ([s, a]) => { if (live) setYoutube({ query, songs: s.items, next: s.nextPageToken, albums: a?.items ?? [], albumsNext: a?.nextPageToken ?? null, error: null }); },
      (e) => { logError('youtube', `Search failed: ${(e as Error).message}`); if (live) setYoutube({ query, songs: [], next: null, albums: [], albumsNext: null, error: (e as Error).message }); },
    ).finally(() => { if (live) setBusy((b) => ({ ...b, youtube: false })); });
    return () => { live = false; };
  }, [query, yt, ytKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Only services that are set up get a section (and are mentioned at all).
  const names = [auReady && 'Audius', mcReady && 'Mixcloud', spReady && 'Spotify', tdReady && 'TIDAL', scReady && 'SoundCloud', ytKey && 'YouTube'].filter(Boolean);
  if (!names.length) return null;
  if (!query) return <p className="muted small pad">Press Search to also search {names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]}.</p>;
  return (
    <>
      {auReady && <AudiusSection query={query} hits={audius?.query === query ? audius : null} busy={auBusy} />}
      {mcReady && <MixcloudSection query={query} hits={mixcloud?.query === query ? mixcloud : null} busy={mcBusy} />}
      {spReady && <SpotifySection query={query} hits={spotify?.query === query ? spotify : null} busy={busy.spotify} />}
      {tdReady && <TidalSection query={query} hits={tidal?.query === query ? tidal : null} busy={tdBusy} />}
      {scReady && <SoundCloudSection query={query} hits={soundcloud?.query === query ? soundcloud : null} busy={scBusy} />}
      {ytKey && <YouTubeSection query={query} hits={youtube?.query === query ? youtube : null} busy={busy.youtube} />}
    </>
  );
}

function Head({ title, onAll }: { title: string; onAll?: () => void }) {
  return <div className="shelf-head"><h2>{title}</h2>{onAll && <button className="see-all" onClick={onAll}>See all</button>}</div>;
}

function SpotifySection({ query, hits, busy }: { query: string; hits: SpotifyHits | null; busy: boolean }) {
  const player = usePlayer();
  const open = (album?: SpotifyAlbum) => {
    if (hits) showSpotify({ query, songs: { items: hits.songs, next: hits.next }, album });
    location.hash = href.spotify();
  };
  const songs = hits?.songs.slice(0, SONGS) ?? [];
  return (
    <section className="stream-results" aria-label="Spotify results">
      <Head title="Spotify" onAll={hits && hits.songs.length > SONGS ? () => open() : undefined} />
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

function SoundCloudSection({ query, hits, busy }: { query: string; hits: SoundCloudHits | null; busy: boolean }) {
  const player = usePlayer();
  const open = () => {
    if (hits) showSoundCloud({ query, songs: { items: hits.songs, next: hits.next }, playlists: { items: hits.playlists, next: hits.playlistsNext } });
    location.hash = href.soundcloud();
  };
  const songs = hits?.songs.slice(0, SONGS) ?? [];
  return (
    <section className="stream-results" aria-label="SoundCloud results">
      <Head title="SoundCloud" onAll={hits && hits.songs.length > SONGS ? () => open() : undefined} />
      {busy && <p className="muted small">Searching SoundCloud…</p>}
      {hits?.error && <div className="notice error">{hits.error}</div>}
      {hits && !hits.error && !hits.songs.length && !hits.playlists.length && <p className="muted small">No SoundCloud results for “{query}”.</p>}
      {songs.length > 0 && <TrackList showLike items={songs.map((t) => ({ key: t.id, track: t }))} onPlay={(i) => player.playTracks(hits!.songs, i)} />}
      {hits && hits.playlists.length > 0 && (
        <Shelf title="SoundCloud playlists">{hits.playlists.map((p) => <SoundCloudPlaylistCard key={p.id} p={p} />)}</Shelf>
      )}
    </section>
  );
}

function AudiusSection({ query, hits, busy }: { query: string; hits: AudiusHits | null; busy: boolean }) {
  const player = usePlayer();
  const open = () => {
    if (hits) showAudius({ query, songs: { items: hits.songs, next: hits.next }, playlists: { items: hits.playlists, next: hits.playlistsNext } });
    location.hash = href.audius();
  };
  const songs = hits?.songs.slice(0, SONGS) ?? [];
  return (
    <section className="stream-results" aria-label="Audius results">
      <Head title="Audius" onAll={hits && hits.songs.length > SONGS ? () => open() : undefined} />
      {busy && <p className="muted small">Searching Audius…</p>}
      {hits?.error && <div className="notice error">{hits.error}</div>}
      {hits && !hits.error && !hits.songs.length && !hits.playlists.length && <p className="muted small">No Audius results for “{query}”.</p>}
      {songs.length > 0 && <TrackList showLike items={songs.map((t) => ({ key: t.id, track: t }))} onPlay={(i) => player.playTracks(hits!.songs, i)} />}
      {hits && hits.playlists.length > 0 && (
        <Shelf title="Audius playlists">{hits.playlists.map((p) => <AudiusPlaylistCard key={p.id} p={p} />)}</Shelf>
      )}
    </section>
  );
}

function MixcloudSection({ query, hits, busy }: { query: string; hits: MixcloudHits | null; busy: boolean }) {
  const player = usePlayer();
  const open = () => {
    if (hits) showMixcloud({ query, mixes: { items: hits.mixes, next: hits.next }, djs: { items: hits.djs, next: hits.djsNext } });
    location.hash = href.mixcloud();
  };
  const mixes = hits?.mixes.slice(0, SONGS) ?? [];
  return (
    <section className="stream-results" aria-label="Mixcloud results">
      <Head title="Mixcloud" onAll={hits && hits.mixes.length > SONGS ? () => open() : undefined} />
      {busy && <p className="muted small">Searching Mixcloud…</p>}
      {hits?.error && <div className="notice error">{hits.error}</div>}
      {hits && !hits.error && !hits.mixes.length && !hits.djs.length && <p className="muted small">No Mixcloud results for “{query}”.</p>}
      {mixes.length > 0 && <TrackList showLike items={mixes.map((t) => ({ key: t.id, track: t }))} onPlay={(i) => player.playTracks(hits!.mixes, i)} />}
      {hits && hits.djs.length > 0 && (
        <Shelf title="Mixcloud DJs & shows">{hits.djs.map((u) => <MixcloudDjCard key={u.username} u={u} />)}</Shelf>
      )}
    </section>
  );
}

function TidalSection({ query, hits, busy }: { query: string; hits: TidalHits | null; busy: boolean }) {
  const player = usePlayer();
  const open = (album?: TidalAlbum) => {
    if (hits) showTidal({ query, songs: { items: hits.songs, next: hits.next }, album });
    location.hash = href.tidal();
  };
  const songs = hits?.songs.slice(0, SONGS) ?? [];
  return (
    <section className="stream-results" aria-label="TIDAL results">
      <Head title="TIDAL" onAll={hits && hits.songs.length > SONGS ? () => open() : undefined} />
      {busy && <p className="muted small">Searching TIDAL…</p>}
      {hits?.error && <div className="notice error">{hits.error}</div>}
      {hits && !hits.error && !hits.songs.length && !hits.albums.length && <p className="muted small">No TIDAL results for “{query}”.</p>}
      {songs.length > 0 && <TrackList showLike items={songs.map((t) => ({ key: t.id, track: t }))} onPlay={(i) => player.playTracks(hits!.songs, i)} />}
      {hits && hits.albums.length > 0 && (
        <Shelf title="TIDAL albums">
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

function YouTubeSection({ query, hits, busy }: { query: string; hits: YouTubeHits | null; busy: boolean }) {
  const player = usePlayer();
  const tracks = useMemo(() => hits?.songs.map((v) => youtubeToTrack(v)) ?? [], [hits]);
  const open = (album?: YouTubeAlbum) => {
    if (hits) {
      showYouTube({
        query, kind: album ? 'albums' : 'songs', album,
        songs: { items: hits.songs, next: hits.next },
        albums: { items: hits.albums, next: hits.albumsNext },
      });
    }
    location.hash = href.youtube();
  };
  const shown = tracks.slice(0, SONGS);
  return (
    <section className="stream-results" aria-label="YouTube results">
      <Head title="YouTube" onAll={hits && tracks.length > SONGS ? () => open() : undefined} />
      {busy && <p className="muted small">Searching YouTube…</p>}
      {hits?.error && <div className="notice error">{hits.error}</div>}
      {hits && !hits.error && !tracks.length && !hits.albums.length && <p className="muted small">No YouTube results for “{query}”.</p>}
      {shown.length > 0 && <TrackList showLike items={shown.map((t) => ({ key: t.id, track: t }))} onPlay={(i) => player.playTracks(tracks, i)} />}
      {hits && hits.albums.length > 0 && (
        <Shelf title="YouTube albums">
          {hits.albums.map((a) => (
            <button key={a.playlistId} className="card" onClick={() => open(a)}>
              {a.thumbnailUrl ? <img className="art-fill yt-cover" src={a.thumbnailUrl} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="art-fill yt-cover" />}
              <span className="card-title ellipsis">{a.title}</span>
              <span className="card-sub ellipsis">{a.artist}</span>
            </button>
          ))}
        </Shelf>
      )}
    </section>
  );
}

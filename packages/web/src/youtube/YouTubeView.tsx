import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { youtubeToTrack, type Track, type YouTubeAlbum, type YouTubeVideo } from '@ump/core';
import { backend } from '../backend';
import { usePlayer } from '../player/PlayerContext';
import { PageHead, PlayRow, formatLong, plural } from '../pages/shared';
import { TrackList } from '../components/TrackList';
import { AlbumLikeButton } from '../components/Like';
import { Icon } from '../ui/icons';
import { useBackLayer } from '../ui/layers';
import { openInYouTubeMusic, youtubeMusicAlbumUrl } from './handoff';
import { logError } from '../log/errorLog';
import { useAppData } from '../AppData';
import { ErrorNotice } from '../components/ErrorNotice';

type Kind = 'songs' | 'albums';
interface Results<T> { query: string; items: T[]; next: string | null }

/** Kept outside the component so leaving and reopening the tab doesn't spend search quota again. */
const memory = {
  query: '', kind: 'songs' as Kind,
  songs: { query: '', items: [], next: null } as Results<YouTubeVideo>,
  albums: { query: '', items: [], next: null } as Results<YouTubeAlbum>,
  album: null as YouTubeAlbum | null,
};

/** Open this tab on results found elsewhere (the Search page), or on one album, without searching again. */
export function showYouTube(o: {
  query: string; kind?: Kind;
  songs?: { items: YouTubeVideo[]; next: string | null };
  albums?: { items: YouTubeAlbum[]; next: string | null };
  album?: YouTubeAlbum;
}) {
  memory.query = o.query;
  memory.kind = o.kind ?? 'songs';
  if (o.songs) memory.songs = { query: o.query, ...o.songs };
  if (o.albums) memory.albums = { query: o.query, ...o.albums };
  memory.album = o.album ?? null;
}

/**
 * YouTube Music search. Songs play from our queue (mixed with any other source) in YouTube's own
 * player, shown in Now Playing: YouTube's terms only allow visible playback, so in the background
 * YouTube songs are skipped. Liking a song or album, or adding songs to a playlist, saves them to
 * the library.
 */
export function YouTubeView() {
  const yt = backend.youtube;
  const player = usePlayer();
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const [query, setQuery] = useState(memory.query);
  const [kind, setKind] = useState<Kind>(memory.kind);
  const [songs, setSongs] = useState(memory.songs);
  const [albums, setAlbums] = useState(memory.albums);
  const [album, setAlbum] = useState<YouTubeAlbum | null>(memory.album);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { yt?.hasKey().then(setHasKey); }, [yt]);
  useEffect(() => { Object.assign(memory, { query, kind, songs, albums, album }); }, [query, kind, songs, albums, album]);

  const songTracks = useMemo(() => songs.items.map((v) => youtubeToTrack(v)), [songs.items]);

  const run = async (k: Kind, q: string, page?: string | null) => {
    if (!yt || !q.trim()) return;
    setBusy(true); setError(null);
    try {
      if (k === 'songs') {
        const p = await yt.search(q, page);
        setSongs((prev) => ({ query: q, next: p.nextPageToken, items: page ? [...prev.items, ...p.items.filter((i) => !prev.items.some((x) => x.videoId === i.videoId))] : p.items }));
      } else {
        const p = await yt.searchAlbums(q, page);
        setAlbums((prev) => ({ query: q, next: p.nextPageToken, items: page ? [...prev.items, ...p.items.filter((i) => !prev.items.some((x) => x.playlistId === i.playlistId))] : p.items }));
      }
    } catch (err) { logError('youtube', `Search failed: ${(err as Error).message}`); setError((err as Error).message); }
    finally { setBusy(false); }
  };
  const submit = (e?: FormEvent) => { e?.preventDefault(); setAlbum(null); void run(kind, query); };
  // Switching to the other kind searches it too (only if it hasn't been searched for this query yet).
  const switchKind = (k: Kind) => {
    setKind(k);
    const done = (k === 'songs' ? songs.query : albums.query) === query.trim();
    if (query.trim() && !done) void run(k, query.trim());
  };

  if (!yt) {
    return <div className="page"><PageHead title="YouTube Music" /><div className="empty">YouTube Music search is available in the Android app.</div></div>;
  }
  if (album) return <AlbumView album={album} onBack={() => setAlbum(null)} />;

  const current = kind === 'songs' ? songs : albums;
  return (
    <div className="page youtube">
      <PageHead brand title="YouTube Music" />
      {hasKey === false && <div className="notice"><span>Add your YouTube API key in <a href="#/settings">⚙ Settings</a> to search YouTube Music.</span></div>}
      <form className="search-box" onSubmit={submit} role="search">
        <Icon name="search" size={20} />
        <input type="search" placeholder="Search YouTube Music" value={query} onChange={(e) => setQuery(e.target.value)} disabled={!hasKey} enterKeyHint="search" aria-label="Search YouTube Music" />
        <button className="pill small accent" type="submit" disabled={!hasKey || busy || !query.trim()}>{busy ? 'Searching…' : 'Search'}</button>
      </form>
      <div className="chips tabs" role="tablist">
        {(['songs', 'albums'] as Kind[]).map((k) => (
          <button key={k} role="tab" aria-selected={kind === k} className={`chip${kind === k ? ' on' : ''}`} onClick={() => switchKind(k)} disabled={!hasKey}>
            {k === 'songs' ? 'Songs' : 'Albums'}
          </button>
        ))}
      </div>
      {error && <ErrorNotice message={error} />}

      {current.items.length === 0 && !busy && hasKey && (
        <div className="empty">
          Search YouTube Music, then play songs, mix them into playlists with your own music, or tap <Icon name="heart" size={16} /> to keep them.<br />
          <span className="muted small">YouTube songs play in YouTube's player on the Now Playing screen and are skipped while the app is in the background. To listen with the screen off, use “Open in YouTube Music” (background play there needs YouTube Premium).</span>
        </div>
      )}
      {kind === 'songs' && songs.items.length > 0 && (
        <TrackList showLike items={songTracks.map((t) => ({ key: t.id, track: t }))} onPlay={(i) => player.playTracks(songTracks, i)} />
      )}
      {kind === 'albums' && albums.items.length > 0 && (
        <div className="grid">
          {albums.items.map((a) => (
            <button key={a.playlistId} className="card" onClick={() => setAlbum(a)}>
              {a.thumbnailUrl ? <img className="art-fill yt-cover" src={a.thumbnailUrl} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="art-fill yt-cover" />}
              <span className="card-title ellipsis">{a.title}</span>
              <span className="card-sub ellipsis">{a.artist}</span>
            </button>
          ))}
        </div>
      )}
      {current.next && <div className="more"><button className="pill" onClick={() => run(kind, current.query, current.next)} disabled={busy}>{busy ? 'Loading…' : 'Load more'}</button></div>}
    </div>
  );
}

function AlbumView({ album, onBack }: { album: YouTubeAlbum; onBack: () => void }) {
  const player = usePlayer();
  const back = useBackLayer(true, onBack);
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { isAlbumLiked, toast } = useAppData();
  const liked = useRef({ isAlbumLiked, toast });
  liked.current = { isAlbumLiked, toast };
  useEffect(() => {
    let live = true;
    backend.youtube!.albumTracks(album).then((t) => {
      if (!live) return;
      setTracks(t);
      // A liked album's saved copy (Library) catches up with YouTube: new songs added, dropped ones taken out.
      if (backend.syncSavedAlbum && liked.current.isAlbumLiked(album.title, album.artist)) {
        backend.syncSavedAlbum(album.title, album.artist, t).then(({ added, removed }) => {
          if (added || removed) liked.current.toast(`Updated "${album.title}" in your library: ${[added ? `${plural(added, 'song')} added` : '', removed ? `${plural(removed, 'song')} removed` : ''].filter(Boolean).join(', ')}`);
        }, (e) => logError('youtube', `Couldn't update the saved album "${album.title}": ${(e as Error).message}`));
      }
    }, (e) => { if (live) setError((e as Error).message); });
    return () => { live = false; };
  }, [album]);
  const list = tracks ?? [];
  const total = list.reduce((s, t) => s + (t.durationSec ?? 0), 0);
  return (
    <div className="page detail">
      <header className="page-head">
        <button className="icon-btn back" onClick={() => back()} aria-label="Back"><Icon name="chevronLeft" size={26} /></button>
      </header>
      <div className="detail-hero">
        <div className="detail-art">{album.thumbnailUrl ? <img className="art-fill yt-cover" src={album.thumbnailUrl} alt="" referrerPolicy="no-referrer" /> : <span className="art-fill yt-cover" />}</div>
        <div className="detail-text">
          <span className="eyebrow">YouTube album</span>
          <h1>{album.title}</h1>
          <span className="detail-link">{album.artist}</span>
          <span className="muted small">{tracks ? [plural(list.length, 'song'), total ? formatLong(total) : null].filter(Boolean).join(' · ') : 'Loading…'}</span>
        </div>
      </div>
      {error && <ErrorNotice message={error} />}
      <PlayRow tracks={list} title={album.title} subtitle={album.artist} extra={<AlbumLikeButton album={album.title} artist={album.artist} tracks={list} />} />
      <div className="row-gap">
        <button className="pill small" onClick={() => { void openInYouTubeMusic(youtubeMusicAlbumUrl(album.playlistId)); }}>
          <Icon name="youtube" size={16} /> Open album in YouTube Music
        </button>
      </div>
      {tracks && <TrackList showLike variant="album" items={list.map((t) => ({ key: t.id, track: t }))} onPlay={(i) => player.playTracks(list, i)} empty="This album has no songs that can be played here." />}
    </div>
  );
}

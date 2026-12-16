import { useEffect, useState, type FormEvent } from 'react';
import type { TidalAlbum, Track } from '@ump/core';
import { backend } from '../backend';
import type { TidalStatus } from '../backend/types';
import { usePlayer } from '../player/PlayerContext';
import { PageHead, PlayRow, formatLong, plural } from '../pages/shared';
import { TrackList } from '../components/TrackList';
import { AlbumLikeButton } from '../components/Like';
import { Icon } from '../ui/icons';
import { useBackLayer } from '../ui/layers';
import { logError } from '../log/errorLog';
import { ErrorNotice } from '../components/ErrorNotice';

type Kind = 'songs' | 'albums';
interface Results<T> { query: string; items: T[]; next: string | null }

/** Kept outside the component so leaving and reopening the tab keeps the results. */
const memory = {
  query: '', kind: 'songs' as Kind,
  songs: { query: '', items: [], next: null } as Results<Track>,
  albums: { query: '', items: [], next: null } as Results<TidalAlbum>,
  album: null as TidalAlbum | null,
};

/** Open this tab on results found elsewhere (the Search page), or on one album, without searching again. */
export function showTidal(o: { query: string; songs?: { items: Track[]; next: string | null }; album?: TidalAlbum }) {
  memory.query = o.query;
  memory.kind = 'songs';
  if (o.songs) memory.songs = { query: o.query, ...o.songs };
  memory.album = o.album ?? null;
}

export function useTidalStatus(): TidalStatus | null {
  const sp = backend.tidal;
  const [st, setSt] = useState<TidalStatus | null>(null);
  useEffect(() => {
    if (!sp) return;
    let live = true;
    const load = () => { void sp.status().then((s) => { if (live) setSt(s); }); };
    load();
    const off = sp.subscribe(load);
    return () => { live = false; off(); };
  }, [sp]);
  return st;
}

/**
 * TIDAL search. Songs and albums can be played, liked and added to playlists like any other song.
 * They play through TIDAL's own player in this app (full songs need a TIDAL subscription), mixed with every other source.
 */
export function TidalView() {
  const sp = backend.tidal;
  const player = usePlayer();
  const st = useTidalStatus();
  const [query, setQuery] = useState(memory.query);
  const [kind, setKind] = useState<Kind>(memory.kind);
  const [songs, setSongs] = useState(memory.songs);
  const [albums, setAlbums] = useState(memory.albums);
  const [album, setAlbum] = useState<TidalAlbum | null>(memory.album);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { Object.assign(memory, { query, kind, songs, albums, album }); }, [query, kind, songs, albums, album]);

  const ready = Boolean(st?.signedIn);
  const run = async (k: Kind, q: string, offset?: string | null) => {
    if (!sp || !q.trim()) return;
    setBusy(true); setError(null);
    try {
      if (k === 'songs') {
        const p = await sp.searchSongs(q, offset ?? null);
        setSongs((prev) => ({ query: q, next: p.next, items: offset ? [...prev.items, ...p.items.filter((i) => !prev.items.some((x) => x.id === i.id))] : p.items }));
      } else {
        const p = await sp.searchAlbums(q, offset ?? null);
        setAlbums((prev) => ({ query: q, next: p.next, items: offset ? [...prev.items, ...p.items.filter((i) => !prev.items.some((x) => x.id === i.id))] : p.items }));
      }
    } catch (err) { logError('tidal', `Search failed: ${(err as Error).message}`); setError((err as Error).message); }
    finally { setBusy(false); }
  };
  const submit = (e?: FormEvent) => { e?.preventDefault(); setAlbum(null); void run(kind, query); };
  const switchKind = (k: Kind) => {
    setKind(k);
    const done = (k === 'songs' ? songs.query : albums.query) === query.trim();
    if (query.trim() && !done) void run(k, query.trim());
  };

  if (!sp) return <div className="page"><PageHead title="TIDAL" /><div className="empty">TIDAL is available in the Android app.</div></div>;
  if (album) return <AlbumView album={album} onBack={() => setAlbum(null)} />;

  const current = kind === 'songs' ? songs : albums;
  return (
    <div className="page youtube tidal">
      <PageHead brand title="TIDAL" />
      {st && !ready && <div className="notice"><span>Sign in to TIDAL in <a href="#/settings">⚙ Settings</a> to search TIDAL.</span></div>}
      <form className="search-box" onSubmit={submit} role="search">
        <Icon name="search" size={20} />
        <input type="search" placeholder="Search TIDAL" value={query} onChange={(e) => setQuery(e.target.value)} disabled={!ready} enterKeyHint="search" aria-label="Search TIDAL" />
        <button className="pill small accent" type="submit" disabled={!ready || busy || !query.trim()}>{busy ? 'Searching…' : 'Search'}</button>
      </form>
      <div className="chips tabs" role="tablist">
        {(['songs', 'albums'] as Kind[]).map((k) => (
          <button key={k} role="tab" aria-selected={kind === k} className={`chip${kind === k ? ' on' : ''}`} onClick={() => switchKind(k)} disabled={!ready}>
            {k === 'songs' ? 'Songs' : 'Albums'}
          </button>
        ))}
      </div>
      {error && <ErrorNotice message={error} />}
      {current.items.length === 0 && !busy && ready && (
        <div className="empty">
          Search TIDAL, then play songs, add them to playlists or tap <Icon name="heart" size={16} /> to keep them.<br />
          <span className="muted small">TIDAL songs play right here, with the screen off too, mixed with all your other songs in one queue. Full songs need a TIDAL subscription; without one TIDAL plays 30-second previews.</span>
        </div>
      )}
      {kind === 'songs' && songs.items.length > 0 && (
        <TrackList showLike items={songs.items.map((t) => ({ key: t.id, track: t }))} onPlay={(i) => player.playTracks(songs.items, i)} />
      )}
      {kind === 'albums' && albums.items.length > 0 && (
        <div className="grid">
          {albums.items.map((a) => (
            <button key={a.id} className="card" onClick={() => setAlbum(a)}>
              {a.artworkUrl ? <img className="art-fill" src={a.artworkUrl} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="art-fill" />}
              <span className="card-title ellipsis">{a.title}</span>
              <span className="card-sub ellipsis">{[a.artist, a.year].filter(Boolean).join(' · ')}</span>
            </button>
          ))}
        </div>
      )}
      {current.next !== null && <div className="more"><button className="pill" onClick={() => run(kind, current.query, current.next)} disabled={busy}>{busy ? 'Loading…' : 'Load more'}</button></div>}
    </div>
  );
}

function AlbumView({ album, onBack }: { album: TidalAlbum; onBack: () => void }) {
  const player = usePlayer();
  const back = useBackLayer(true, onBack);
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    backend.tidal!.albumTracks(album).then((t) => { if (live) setTracks(t); }, (e) => { if (live) setError((e as Error).message); });
    return () => { live = false; };
  }, [album]);
  const list = tracks ?? [];
  const total = list.reduce((s, t) => s + (t.durationSec ?? 0), 0);
  // Liked albums are keyed by the album artist the songs carry.
  const artist = list[0]?.albumArtist || album.artist;
  return (
    <div className="page detail">
      <header className="page-head">
        <button className="icon-btn back" onClick={() => back()} aria-label="Back"><Icon name="chevronLeft" size={26} /></button>
      </header>
      <div className="detail-hero">
        <div className="detail-art">{album.artworkUrl ? <img className="art-fill" src={album.artworkUrl} alt="" referrerPolicy="no-referrer" /> : <span className="art-fill" />}</div>
        <div className="detail-text">
          <span className="eyebrow">TIDAL album</span>
          <h1>{album.title}</h1>
          <span className="detail-link">{album.artist}</span>
          <span className="muted small">{tracks ? [album.year, plural(list.length, 'song'), total ? formatLong(total) : null].filter(Boolean).join(' · ') : 'Loading…'}</span>
        </div>
      </div>
      {error && <ErrorNotice message={error} />}
      <PlayRow tracks={list} title={album.title} subtitle={album.artist} extra={<AlbumLikeButton album={album.title} artist={artist} tracks={list} />} />
      {tracks && <TrackList showLike variant="album" items={list.map((t) => ({ key: t.id, track: t }))} onPlay={(i) => player.playTracks(list, i)} empty="This album has no songs that can be played." />}
    </div>
  );
}

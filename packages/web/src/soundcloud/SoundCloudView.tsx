import { useEffect, useState, type FormEvent } from 'react';
import type { SoundCloudPlaylist, SoundCloudUser, Track } from '@ump/core';
import { backend } from '../backend';
import { usePlayer } from '../player/PlayerContext';
import { PageHead, PlayRow, formatLong, plural } from '../pages/shared';
import { TrackList } from '../components/TrackList';
import { AlbumLikeButton } from '../components/Like';
import { Icon } from '../ui/icons';
import { go, href } from '../ui/router';
import { logError } from '../log/errorLog';
import { ErrorNotice } from '../components/ErrorNotice';

type Kind = 'songs' | 'playlists' | 'artists';
interface Results<T> { query: string; items: T[]; next: number | null }

/** Kept outside the component so leaving and coming back shows the same results. */
const memory = {
  query: '', kind: 'songs' as Kind,
  songs: { query: '', items: [], next: null } as Results<Track>,
  playlists: { query: '', items: [], next: null } as Results<SoundCloudPlaylist>,
  artists: { query: '', items: [], next: null } as Results<SoundCloudUser>,
};

/** Open the SoundCloud page on results found elsewhere (the Search page) without searching again. */
export function showSoundCloud(o: { query: string; kind?: Kind; songs?: { items: Track[]; next: number | null }; playlists?: { items: SoundCloudPlaylist[]; next: number | null } }) {
  memory.query = o.query;
  memory.kind = o.kind ?? 'songs';
  if (o.songs) memory.songs = { query: o.query, ...o.songs };
  if (o.playlists) memory.playlists = { query: o.query, ...o.playlists };
}

export function PlaylistCover({ url, round = false }: { url: string | null; round?: boolean }) {
  return url
    ? <img className={`art-fill sc-cover${round ? ' round' : ''}`} src={url} alt="" loading="lazy" referrerPolicy="no-referrer" />
    : <span className={`art-fill sc-cover${round ? ' round' : ''}`}><Icon name={round ? 'user' : 'soundcloud'} size={40} /></span>;
}

export function SoundCloudPlaylistCard({ p }: { p: SoundCloudPlaylist }) {
  return (
    <a className="card" href={href.soundcloudPlaylist(p.id)}>
      <PlaylistCover url={p.artworkUrl} />
      <span className="card-title ellipsis">{p.title}</span>
      <span className="card-sub ellipsis">{p.artist} · {plural(p.trackCount, 'song')}</span>
    </a>
  );
}

/**
 * SoundCloud (Tunebridge 2): free songs anyone can hear in full; Go+ songs and previews are left out. Songs play in our
 * own player (EQ, crossfade and the visualizer work), mixed with every other source. Liking a song or adding it to a
 * playlist saves it to the library.
 */
export function SoundCloudView({ playlist, user }: { playlist?: number; user?: number }) {
  if (!backend.soundcloud) return <div className="page"><PageHead title="SoundCloud" /><div className="empty">SoundCloud is only in Tunebridge 2.</div></div>;
  if (playlist) return <PlaylistPage key={playlist} id={playlist} />;
  if (user) return <UserPage key={user} id={user} />;
  return <SearchPage />;
}

function SearchPage() {
  const sc = backend.soundcloud!;
  const player = usePlayer();
  const [query, setQuery] = useState(memory.query);
  const [kind, setKind] = useState<Kind>(memory.kind);
  const [songs, setSongs] = useState(memory.songs);
  const [playlists, setPlaylists] = useState(memory.playlists);
  const [artists, setArtists] = useState(memory.artists);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { Object.assign(memory, { query, kind, songs, playlists, artists }); }, [query, kind, songs, playlists, artists]);

  const run = async (k: Kind, q: string, offset = 0) => {
    if (!q.trim()) return;
    setBusy(true); setError(null);
    const add = <T,>(prev: Results<T>, items: T[], next: number | null, same: (a: T, b: T) => boolean): Results<T> =>
      ({ query: q, next, items: offset ? [...prev.items, ...items.filter((i) => !prev.items.some((x) => same(x, i)))] : items });
    try {
      if (k === 'songs') { const p = await sc.searchTracks(q, offset); setSongs((prev) => add(prev, p.items, p.next, (a, b) => a.id === b.id)); }
      else if (k === 'playlists') { const p = await sc.searchPlaylists(q, offset); setPlaylists((prev) => add(prev, p.items, p.next, (a, b) => a.id === b.id)); }
      else { const p = await sc.searchUsers(q, offset); setArtists((prev) => add(prev, p.items, p.next, (a, b) => a.id === b.id)); }
    } catch (err) { logError('soundcloud', `Search failed: ${(err as Error).message}`); setError((err as Error).message); }
    finally { setBusy(false); }
  };
  const submit = (e?: FormEvent) => { e?.preventDefault(); void run(kind, query); };
  const switchKind = (k: Kind) => {
    setKind(k);
    const done = { songs, playlists, artists }[k].query === query.trim();
    if (query.trim() && !done) void run(k, query.trim());
  };
  const current = { songs, playlists, artists }[kind];
  const labels: Record<Kind, string> = { songs: 'Songs', playlists: 'Playlists', artists: 'Artists' };

  return (
    <div className="page soundcloud">
      <PageHead brand title="SoundCloud" />
      <form className="search-box" onSubmit={submit} role="search">
        <Icon name="search" size={20} />
        <input type="search" placeholder="Search SoundCloud" value={query} onChange={(e) => setQuery(e.target.value)} enterKeyHint="search" aria-label="Search SoundCloud" />
        <button className="pill small accent" type="submit" disabled={busy || !query.trim()}>{busy ? 'Searching…' : 'Search'}</button>
      </form>
      <div className="chips tabs" role="tablist">
        {(Object.keys(labels) as Kind[]).map((k) => (
          <button key={k} role="tab" aria-selected={kind === k} className={`chip${kind === k ? ' on' : ''}`} onClick={() => switchKind(k)}>{labels[k]}</button>
        ))}
      </div>
      {error && <ErrorNotice message={error} />}
      {current.items.length === 0 && !busy && (
        <div className="empty">
          {current.query ? `Nothing on SoundCloud for “${current.query}” that can be played in full.` : 'Search SoundCloud, then play songs, mix them into your playlists, or tap ♥ to keep them.'}<br />
          <span className="muted small">Only free songs anyone can hear in full; Go+ songs and previews are left out.</span>
        </div>
      )}
      {kind === 'songs' && songs.items.length > 0 && (
        <TrackList showLike items={songs.items.map((t) => ({ key: t.id, track: t }))} onPlay={(i) => player.playTracks(songs.items, i)} />
      )}
      {kind === 'playlists' && playlists.items.length > 0 && <div className="grid">{playlists.items.map((p) => <SoundCloudPlaylistCard key={p.id} p={p} />)}</div>}
      {kind === 'artists' && artists.items.length > 0 && (
        <div className="grid">
          {artists.items.map((u) => (
            <a key={u.id} className="card artist-card" href={href.soundcloudUser(u.id)}>
              <PlaylistCover url={u.avatarUrl} round />
              <span className="card-title ellipsis">{u.name}</span>
              <span className="card-sub ellipsis">{u.followers ? `${u.followers.toLocaleString()} followers` : plural(u.trackCount, 'song')}</span>
            </a>
          ))}
        </div>
      )}
      {current.next != null && <div className="more"><button className="pill" onClick={() => run(kind, current.query, current.next!)} disabled={busy}>{busy ? 'Loading…' : 'Load more'}</button></div>}
    </div>
  );
}

function BackHead() {
  return (
    <header className="page-head">
      <button className="icon-btn back" onClick={() => (history.length > 1 ? history.back() : go(href.soundcloud()))} aria-label="Back"><Icon name="chevronLeft" size={26} /></button>
    </header>
  );
}

function PlaylistPage({ id }: { id: number }) {
  const player = usePlayer();
  const [data, setData] = useState<{ playlist: SoundCloudPlaylist; tracks: Track[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    backend.soundcloud!.playlist(id).then((d) => { if (live) setData(d); }, (e: Error) => { if (live) { setError(e.message); logError('soundcloud', `Playlist ${id}: ${e.message}`); } });
    return () => { live = false; };
  }, [id]);
  const p = data?.playlist;
  const list = data?.tracks ?? [];
  const total = list.reduce((s, t) => s + (t.durationSec ?? 0), 0);
  const left = p ? p.trackCount - list.length : 0;
  return (
    <div className="page detail">
      <BackHead />
      <div className="detail-hero">
        <div className="detail-art"><PlaylistCover url={p?.artworkUrl ?? null} /></div>
        <div className="detail-text">
          <span className="eyebrow"><Icon name="soundcloud" size={13} /> SoundCloud {p?.isAlbum ? 'album' : 'playlist'}</span>
          <h1>{p?.title ?? (error ? 'Not available' : 'Loading…')}</h1>
          <span className="muted small">{p ? [p.artist, plural(list.length, 'song'), total ? formatLong(total) : null].filter(Boolean).join(' · ') : ' '}</span>
        </div>
      </div>
      {error && <ErrorNotice message={error} />}
      {p && <PlayRow tracks={list} title={p.title} subtitle={p.artist} extra={p.isAlbum ? <AlbumLikeButton album={p.title} artist={p.artist} tracks={list} /> : undefined} />}
      {left > 0 && <p className="muted small">{plural(left, 'song')} left out: Go+ only, previews or not available.</p>}
      {data && <TrackList showLike variant={p?.isAlbum ? 'album' : undefined} items={list.map((t) => ({ key: t.id, track: t }))} onPlay={(i) => player.playTracks(list, i)} empty="None of these songs can be played in full here." />}
    </div>
  );
}

function UserPage({ id }: { id: number }) {
  const player = usePlayer();
  const sc = backend.soundcloud!;
  const [user, setUser] = useState<SoundCloudUser | null>(null);
  const [songs, setSongs] = useState<{ items: Track[]; next: number | null } | null>(null);
  const [lists, setLists] = useState<SoundCloudPlaylist[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    const fail = (e: Error) => { if (live) { setError(e.message); logError('soundcloud', `Artist ${id}: ${e.message}`); } };
    sc.user(id).then((u) => live && setUser(u), fail);
    sc.userTracks(id).then((p) => live && setSongs(p), fail);
    sc.userPlaylists(id).then((l) => live && setLists(l), () => {});
    return () => { live = false; };
  }, [id, sc]);
  const more = async () => {
    if (!songs?.next) return;
    setBusy(true);
    try { const p = await sc.userTracks(id, songs.next); setSongs({ items: [...songs.items, ...p.items.filter((t) => !songs.items.some((x) => x.id === t.id))], next: p.next }); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const list = songs?.items ?? [];
  return (
    <div className="page detail">
      <BackHead />
      <div className="detail-hero">
        <div className="detail-art round"><PlaylistCover url={user?.avatarUrl ?? null} round /></div>
        <div className="detail-text">
          <span className="eyebrow"><Icon name="soundcloud" size={13} /> SoundCloud artist</span>
          <h1>{user?.name ?? (error ? 'Not available' : 'Loading…')}</h1>
          <span className="muted small">{user ? [user.followers ? `${user.followers.toLocaleString()} followers` : '', plural(user.trackCount, 'upload')].filter(Boolean).join(' · ') : ' '}</span>
        </div>
      </div>
      {error && <ErrorNotice message={error} />}
      {list.length > 0 && <PlayRow tracks={list} title={user?.name ?? 'SoundCloud'} subtitle="Uploads" />}
      {lists.length > 0 && (
        <section className="shelf">
          <div className="shelf-head"><h2>Playlists & albums</h2></div>
          <div className="shelf-row">{lists.map((p) => <SoundCloudPlaylistCard key={p.id} p={p} />)}</div>
        </section>
      )}
      {songs && (
        <section>
          <div className="shelf-head"><h2>Uploads</h2></div>
          <TrackList showLike items={list.map((t) => ({ key: t.id, track: t }))} onPlay={(i) => player.playTracks(list, i)} empty="No uploads that can be played in full here." />
        </section>
      )}
      {songs?.next != null && <div className="more"><button className="pill" onClick={() => void more()} disabled={busy}>{busy ? 'Loading…' : 'Load more'}</button></div>}
    </div>
  );
}

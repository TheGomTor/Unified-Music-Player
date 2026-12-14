import { useState } from 'react';
import { backend } from '../backend';
import { useAppData } from '../AppData';
import { usePlayer, usePlayerState } from '../player/PlayerContext';
import { AlbumCard, ArtistCard, PlaylistCard, Shelf, SmartCard, TrackCard } from '../components/Cards';
import { Icon } from '../ui/icons';
import { href } from '../ui/router';
import { PageHead, plural, useLoad } from './shared';
import { Sheet } from '../ui/Sheet';
import { useRemoveFromLibrary } from '../components/RemoveSongs';

/** Recently added shows only albums added after the last Clear (localStorage, this device). */
const CLEARED_KEY = 'ump.recentClearedAt.v1';
function readClearedAt(): number {
  try { return Number(localStorage.getItem(CLEARED_KEY)) || 0; } catch { return 0; }
}

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

export function Home() {
  const player = usePlayer();
  const { history } = usePlayerState();
  const { playlists, smartPlaylists, stats, libraryVersion, refresh, startRefresh, toast } = useAppData();
  const removeFromLibrary = useRemoveFromLibrary();
  const [clearedAt, setClearedAt] = useState(readClearedAt);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const recent = useLoad((signal) => backend.albums({ sort: 'recent', limit: 60 }, signal), [libraryVersion]);
  const recentAlbums = (recent.data?.albums ?? [])
    .filter((a) => !clearedAt || (a.addedAt !== null && Date.parse(a.addedAt) > clearedAt))
    .slice(0, 12);
  const artists = useLoad((signal) => backend.artists({ limit: 16 }, signal), [libraryVersion]);
  const empty = stats !== null && stats.total === 0;

  const shuffleAll = async () => {
    const page = await backend.tracks({ limit: 1000 });
    if (!page.tracks.length) return;
    player.setShuffle(true);
    player.playTracks(page.tracks, Math.floor(Math.random() * page.tracks.length));
  };

  const markCleared = () => {
    const now = Date.now();
    try { localStorage.setItem(CLEARED_KEY, String(now)); } catch { /* storage unavailable: clears for this visit only */ }
    setClearedAt(now);
  };
  const clearList = () => { markCleared(); setAsking(false); toast('Recently added cleared. Your songs are still in your library.'); };
  const clearAndRemove = async () => {
    setBusy(true);
    try {
      const ids = await backend.browseTrackIds({ kind: 'albums', keys: recentAlbums.map((a) => a.key) });
      markCleared();
      setAsking(false);
      await removeFromLibrary(ids, plural(recentAlbums.length, 'album'));
    } catch {
      toast('Couldn\'t clear Recently added. Please try again.');
    } finally { setBusy(false); }
  };
  const songCount = recentAlbums.reduce((n, a) => n + a.trackCount, 0);

  return (
    <div className="page home">
      <PageHead brand title={greeting()} actions={<a className="icon-btn" href={href.settings()} aria-label="Settings"><Icon name="settings" /></a>} />
      {empty ? (
        <div className="hero-empty">
          <Icon name="note" size={44} />
          <h2>Your library is empty</h2>
          <p className="muted">{backend.kind === 'device' ? 'Allow access to music on this phone, or connect a Subsonic/Navidrome server in Settings.' : 'Set MUSIC_DIR (and optionally Subsonic) on the server, then rescan.'}</p>
          <div className="row-gap">
            <button className="pill accent" onClick={startRefresh} disabled={refresh?.running}><Icon name="refresh" size={18} /> {refresh?.running ? 'Scanning…' : 'Rescan'}</button>
            <a className="pill" href={href.settings()}><Icon name="settings" size={18} /> Settings</a>
          </div>
        </div>
      ) : (
        <div className="quick-row">
          <button className="pill accent" onClick={shuffleAll}><Icon name="shuffle" size={18} /> Shuffle all</button>
          <a className="pill" href={href.library('songs')}><Icon name="note" size={18} /> {stats ? `${stats.total} songs` : 'Songs'}</a>
          <a className="pill" href={href.liked()}><Icon name="heartFill" size={18} /> Liked</a>
          <a className="pill" href={href.search()}><Icon name="search" size={18} /> Search</a>
        </div>
      )}

      {history.length > 0 && (
        <Shelf title="Recently played">
          {history.slice(0, 15).map((t, i) => <TrackCard key={t.id} t={t} onPlay={() => player.playTracks(history.slice(0, 50), i)} />)}
        </Shelf>
      )}
      {recentAlbums.length > 0 && (
        <Shelf title="Recently added" action={<span className="shelf-actions"><button className="see-all" onClick={() => setAsking(true)}>Clear</button><a className="see-all" href={href.library('albums')}>See all</a></span>}>
          {recentAlbums.map((a) => <AlbumCard key={a.key} a={a} />)}
        </Shelf>
      )}
      {playlists.length + smartPlaylists.length > 0 && (
        <Shelf title="Your playlists" action={<a className="see-all" href={href.library('playlists')}>See all</a>}>
          {smartPlaylists.filter((p) => p.trackCount > 0).map((p) => <SmartCard key={p.id} p={p} />)}
          {playlists.map((p) => <PlaylistCard key={p.id} p={p} />)}
        </Shelf>
      )}
      {artists.data && artists.data.artists.length > 0 && (
        <Shelf title="Artists" action={<a className="see-all" href={href.library('artists')}>See all</a>}>
          {artists.data.artists.map((a) => <ArtistCard key={a.key} a={a} />)}
        </Shelf>
      )}
      <Sheet open={asking} onDismiss={() => { if (!busy) setAsking(false); }} label="Clear Recently added">
        <div className="sheet-body clear-recent">
          <h2 className="sheet-title">Clear Recently added?</h2>
          <p className="muted small">The list shows {plural(recentAlbums.length, 'album')} ({plural(songCount, 'song')}). Do you also want to remove these songs?</p>
          <button className="pill accent big" disabled={busy} onClick={clearList}>Just clear the list</button>
          <p className="muted small">The songs stay in your library, playlists and Liked. Only songs added from now on show here.</p>
          <button className="pill danger big" disabled={busy} onClick={() => void clearAndRemove()}>{busy ? 'Removing…' : 'Also remove the songs'}</button>
          <p className="muted small">They leave your library, playlists and Liked. Files on your phone aren't deleted, and Library › Removed can bring the songs back.</p>
          <button className="pill big" disabled={busy} onClick={() => setAsking(false)}>Cancel</button>
        </div>
      </Sheet>
    </div>
  );
}

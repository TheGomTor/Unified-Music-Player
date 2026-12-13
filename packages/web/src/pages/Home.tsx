import { backend } from '../backend';
import { useAppData } from '../AppData';
import { usePlayer, usePlayerState } from '../player/PlayerContext';
import { AlbumCard, ArtistCard, PlaylistCard, Shelf, TrackCard } from '../components/Cards';
import { Icon } from '../ui/icons';
import { href } from '../ui/router';
import { PageHead, useLoad } from './shared';

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

export function Home() {
  const player = usePlayer();
  const { history } = usePlayerState();
  const { playlists, stats, libraryVersion, refresh, startRefresh } = useAppData();
  const recent = useLoad((signal) => backend.albums({ sort: 'recent', limit: 12 }, signal), [libraryVersion]);
  const artists = useLoad((signal) => backend.artists({ limit: 16 }, signal), [libraryVersion]);
  const empty = stats !== null && stats.total === 0;

  const shuffleAll = async () => {
    const page = await backend.tracks({ limit: 1000 });
    if (!page.tracks.length) return;
    player.setShuffle(true);
    player.playTracks(page.tracks, Math.floor(Math.random() * page.tracks.length));
  };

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
      {recent.data && recent.data.albums.length > 0 && (
        <Shelf title="Recently added" action={<a className="see-all" href={href.library('albums')}>See all</a>}>
          {recent.data.albums.map((a) => <AlbumCard key={a.key} a={a} />)}
        </Shelf>
      )}
      {playlists.length > 0 && (
        <Shelf title="Your playlists" action={<a className="see-all" href={href.library('playlists')}>See all</a>}>
          {playlists.map((p) => <PlaylistCard key={p.id} p={p} />)}
        </Shelf>
      )}
      {artists.data && artists.data.artists.length > 0 && (
        <Shelf title="Artists" action={<a className="see-all" href={href.library('artists')}>See all</a>}>
          {artists.data.artists.map((a) => <ArtistCard key={a.key} a={a} />)}
        </Shelf>
      )}
    </div>
  );
}

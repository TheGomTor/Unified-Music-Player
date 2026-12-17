import { SetupAssistant } from './setup/SetupAssistant';
import { Logo } from './ui/Logo';
import { homeIconName, useColors } from './ui/colors';
import { nativeAppIcon } from './backend/native';
import { useEffectiveTheme } from './ui/themes';
import { DuplicatesPage } from './pages/Duplicates';
import { StatsPage } from './pages/Stats';
import { PodcastPage, RadioPodcastsPage } from './pages/RadioPodcasts';
import { RecapPage } from './pages/Recap';
import { useEffect, useRef, useState } from 'react';
import { backend } from './backend';
import { AppDataProvider, useAppData } from './AppData';
import { PlayerProvider, usePlayer, usePlayerState } from './player/PlayerContext';
import { TrackMenuProvider } from './ui/TrackMenu';
import { useApplyTheme, useArtColor } from './ui/theme';
import { useHomeWidget } from './player/homeWidget';
import { useAutoUpdateCheck } from './update/updates';
import { UpdatePrompt } from './update/UpdatePrompt';
import { useCar } from './player/car';
import { Icon, type IconName } from './ui/icons';
import { href, useRoute, type Route } from './ui/router';
import { LikedSongsPage } from './pages/Liked';
import { MiniPlayer, NowPlaying, PlayerBar } from './components/Player';
import { PlaylistTile } from './components/Cards';
import { Home } from './pages/Home';
import { Search } from './pages/Search';
import { Library } from './pages/Library';
import { AlbumPage } from './pages/Album';
import { ArtistPage } from './pages/Artist';
import { GenrePage, YearsPage } from './pages/Browse';
import { FolderPage } from './pages/Folders';
import { PlaylistPage } from './pages/Playlist';
import { SmartPlaylistPage } from './pages/SmartPlaylist';
import { QueuePage } from './pages/Queue';
import { SettingsView } from './components/SettingsView';
import { YouTubeView } from './youtube/YouTubeView';
import { SpotifyView } from './spotify/SpotifyView';
import { TidalView } from './tidal/TidalView';
import { SoundCloudView } from './soundcloud/SoundCloudView';
import { AudiusView } from './audius/AudiusView';
import { MixcloudView } from './mixcloud/MixcloudView';
import { GuidePage } from './pages/Guide';
import { overallLight, StreamingSheet, useStreamingStatus } from './components/StreamingMenu';
import { ErrorNotice } from './components/ErrorNotice';

type Tab = { key: string; label: string; icon: IconName; to: string; match: (r: Route) => boolean };

const BASE_TABS: Tab[] = [
  { key: 'home', label: 'Home', icon: 'home', to: href.home(), match: (r) => r.kind === 'home' || r.kind === 'settings' },
  { key: 'search', label: 'Search', icon: 'search', to: href.search(), match: (r) => r.kind === 'search' },
  { key: 'library', label: 'Library', icon: 'library', to: href.library(), match: (r) => ['library', 'album', 'artist', 'playlist', 'smart'].includes(r.kind) },
];
const isStreamingRoute = (r: Route) => r.kind === 'youtube' || r.kind === 'spotify' || r.kind === 'tidal' || r.kind === 'soundcloud' || r.kind === 'audius' || r.kind === 'mixcloud';

/**
 * One Streaming button in place of a tab per service: it opens the list of services with their lights.
 * The dot on it is the overall light (green if any service is ready). Hidden where there are no services (computer).
 */
function StreamingButton({ route, side }: { route: Route; side?: boolean }) {
  const list = useStreamingStatus();
  const [open, setOpen] = useState(false);
  if (list.length === 0) return null;
  const light = overallLight(list.map((e) => e.light));
  const on = isStreamingRoute(route);
  return (
    <>
      <button type="button" className={side ? `side-link${on ? ' on' : ''}` : on ? 'on' : ''} onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label={`Streaming services (${light === 'ready' ? 'on' : light === 'setup' ? 'not set up' : 'off'})`}>
        <span className="stream-icon"><Icon name="streaming" size={side ? 20 : 24} strokeWidth={on ? 2.4 : 2} /><span className={`light ${light}`} /></span>
        {side ? ' Streaming' : <span>Streaming</span>}
      </button>
      <StreamingSheet open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function Page({ route }: { route: Route }) {
  switch (route.kind) {
    case 'home': return <Home />;
    case 'search': return <Search />;
    case 'library': return <Library tab={route.tab} />;
    case 'album': return <AlbumPage key={`${route.artist}/${route.album}`} artist={route.artist} album={route.album} />;
    case 'artist': return <ArtistPage key={route.name} name={route.name} />;
    case 'folder': return <FolderPage key={route.path} path={route.path} />;
    case 'genre': return <GenrePage key={route.name} name={route.name} />;
    case 'years': return <YearsPage key={`${route.from}-${route.to}`} from={route.from} to={route.to} />;
    case 'playlist': return <PlaylistPage key={route.id} id={route.id} />;
    case 'smart': return <SmartPlaylistPage key={route.id} id={route.id} />;
    case 'liked': return <LikedSongsPage />;
    case 'duplicates': return <DuplicatesPage />;
    case 'stats': return <StatsPage />;
    case 'radio': return <RadioPodcastsPage tab={route.tab} />;
    case 'podcast': return <PodcastPage key={route.feed} feed={route.feed} />;
    case 'recap': return <RecapPage year={route.year} />;
    case 'queue': return <QueuePage />;
    case 'settings': return <SettingsView />;
    case 'youtube': return <YouTubeView />;
    case 'spotify': return <SpotifyView />;
    case 'tidal': return backend.tidal ? <TidalView /> : <Home />;
    case 'soundcloud': return backend.soundcloud ? <SoundCloudView playlist={route.playlist} user={route.user} /> : <Home />;
    case 'mixcloud': return backend.mixcloud ? <MixcloudView user={route.user} /> : <Home />;
    case 'audius': return backend.audius ? <AudiusView playlist={route.playlist} user={route.user} /> : <Home />;
    case 'guide': if (route.id === 'tidal' && !backend.tidal) return <Home />; return <GuidePage key={route.id} id={route.id} />;
  }
}

function Sidebar({ route }: { route: Route }) {
  const { playlists, smartPlaylists } = useAppData();
  return (
    <nav className="sidebar" aria-label="Main">
      <div className="brand"><Logo size={30} className="brand-mark" /> Tunebridge</div>
      {BASE_TABS.map((t) => <a key={t.key} href={t.to} className={`side-link${t.match(route) && route.kind !== 'settings' ? ' on' : ''}`}><Icon name={t.icon} /> {t.label}</a>)}
      <StreamingButton route={route} side />
      <a href={href.queue()} className={`side-link${route.kind === 'queue' ? ' on' : ''}`}><Icon name="queue" /> Queue</a>
      <a href={href.settings()} className={`side-link${route.kind === 'settings' ? ' on' : ''}`}><Icon name="settings" /> Settings</a>
      <div className="side-head">Playlists</div>
      <div className="side-list">
        {playlists.length === 0 && smartPlaylists.length === 0 && <div className="muted small pad">No playlists yet</div>}
        {smartPlaylists.map((p) => (
          <a key={p.id} href={href.smart(p.id)} className={`side-pl${route.kind === 'smart' && route.id === p.id ? ' on' : ''}`}>
            <PlaylistTile name={p.name} size={32} art={p.art} smart /><span className="ellipsis">{p.name}</span>
          </a>
        ))}
        {playlists.map((p) => (
          <a key={p.id} href={href.playlist(p.id)} className={`side-pl${route.kind === 'playlist' && route.id === p.id ? ' on' : ''}`}>
            <PlaylistTile name={p.name} size={32} art={p.art} /><span className="ellipsis">{p.name}</span>
          </a>
        ))}
      </div>
    </nav>
  );
}

function TabBar({ route }: { route: Route }) {
  return (
    <nav className="tabbar" aria-label="Main">
      {BASE_TABS.map((t) => (
        <a key={t.key} href={t.to} className={t.match(route) ? 'on' : ''} aria-current={t.match(route) ? 'page' : undefined}>
          <Icon name={t.icon} size={24} strokeWidth={t.match(route) ? 2.4 : 2} /><span>{t.label}</span>
        </a>
      ))}
      <StreamingButton route={route} />
    </nav>
  );
}

function useKeyboardShortcuts(openPlayer: () => void) {
  const player = usePlayer();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || el.isContentEditable || e.ctrlKey || e.metaKey || e.altKey) return;
      const s = player.getSnapshot();
      if (e.key === ' ' && !(el instanceof HTMLButtonElement)) { e.preventDefault(); player.toggle(); }
      else if (e.key === 'ArrowRight' && e.shiftKey) player.next();
      else if (e.key === 'ArrowLeft' && e.shiftKey) player.previous();
      else if (e.key === 'ArrowRight') player.seek(s.engine.currentTime + 5);
      else if (e.key === 'ArrowLeft') player.seek(s.engine.currentTime - 5);
      else if (e.key.toLowerCase() === 'm') player.setMuted(!s.engine.muted);
      else if (e.key.toLowerCase() === 's') player.toggleShuffle();
      else if (e.key.toLowerCase() === 'r') player.cycleRepeat();
      else if (e.key.toLowerCase() === 'f' && s.current) openPlayer();
      else if (e.key === '/') { e.preventDefault(); location.hash = href.search(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [player, openPlayer]);
}

function Shell() {
  const route = useRoute();
  const { toasts, dismissToast, serverError, toast } = useAppData();
  const [updateOffer, closeUpdate] = useAutoUpdateCheck();
  const player = usePlayer();
  const { current, notice } = usePlayerState();
  const [npOpen, setNpOpen] = useState(false);
  const main = useRef<HTMLElement>(null);
  const artColor = useArtColor(current);
  useApplyTheme(artColor);
  useHomeIcon();
  useHomeWidget(artColor, () => setNpOpen(true));
  useCar();
  useKeyboardShortcuts(() => setNpOpen(true));
  // New page: start at the top (but keep position when only the library tab changes).
  const pageKey = route.kind === 'library' ? 'library' : JSON.stringify(route);
  useEffect(() => { main.current?.scrollTo({ top: 0 }); }, [pageKey]);

  return (
    <div className={`app${current ? ' has-player' : ''}`}>
      <div className="app-glow" aria-hidden />
      <div className="statusbar-scrim" aria-hidden />
      <Sidebar route={route} />
      <UpdatePrompt offer={updateOffer} onClose={closeUpdate} />
      <main className="main" ref={main}>
        {serverError && <ErrorNotice message={serverError} />}
        <Page route={route} />
      </main>
      <div className="bottom-dock">
        {notice && <div className={`player-notice${npOpen ? ' over-np' : ''}`} role="status" onClick={() => player.dismissNotice()}>{notice}</div>}
        <div className="toasts" aria-live="polite">{toasts.map((t) => (
          <div key={t.id} className={`toast${t.action ? ' has-action' : ''}`}>
            <span>{t.msg}</span>
            {t.action && <button className="toast-action" onClick={() => { dismissToast(t.id); t.action!.run(); }}>{t.action.label}</button>}
          </div>
        ))}</div>
        <div className="phone-only"><MiniPlayer npOpen={npOpen} onOpen={() => setNpOpen(true)} /></div>
        <div className="desktop-only"><PlayerBar onOpen={() => setNpOpen(true)} /></div>
        <TabBar route={route} />
      </div>
      <NowPlaying open={npOpen} onClose={() => setNpOpen(false)} />
      <SetupAssistant />
    </div>
  );
}

export default function App() {
  return (
    <AppDataProvider>
      <PlayerProvider>
        <TrackMenuProvider>
          <Shell />
        </TrackMenuProvider>
      </PlayerProvider>
    </AppDataProvider>
  );
}

/** Home-screen icon colour (Settings › Look › Home-screen icon too); sent at start-up and on every change. */
function useHomeIcon() {
  const name = homeIconName(useColors(), useEffectiveTheme());
  useEffect(() => { void nativeAppIcon?.setIcon({ name }).catch(() => {}); }, [name]);
}

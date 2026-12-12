import { useEffect, useState } from 'react';
import { backend } from './backend';
import { AppDataProvider, useAppData } from './AppData';
import { PlayerProvider } from './player/PlayerContext';
import { LibraryView } from './components/LibraryView';
import { PlaylistView } from './components/PlaylistView';
import { QueueView } from './components/QueueView';
import { NowPlayingBar } from './components/NowPlayingBar';
import { SettingsView } from './components/SettingsView';
import { YouTubeView } from './youtube/YouTubeView';

type Route = { kind: 'library' } | { kind: 'queue' } | { kind: 'settings' } | { kind: 'youtube' } | { kind: 'playlist'; id: number };

function parseHash(h: string): Route {
  const m = h.match(/^#\/playlist\/(\d+)/);
  if (m) return { kind: 'playlist', id: Number(m[1]) };
  if (h.startsWith('#/queue')) return { kind: 'queue' };
  if (h.startsWith('#/settings')) return { kind: 'settings' };
  if (h.startsWith('#/youtube')) return { kind: 'youtube' };
  return { kind: 'library' };
}

function useRoute(): [Route, (hash: string) => void] {
  const [route, setRoute] = useState(() => parseHash(location.hash));
  useEffect(() => {
    const on = () => setRoute(parseHash(location.hash));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return [route, (h) => { location.hash = h; }];
}

function Sidebar({ route, go }: { route: Route; go: (h: string) => void }) {
  const { playlists, providers, refresh, startRefresh, reloadPlaylists, toast } = useAppData();
  const newPlaylist = async () => {
    const name = window.prompt('Playlist name');
    if (!name?.trim()) return;
    const p = await backend.createPlaylist(name);
    await reloadPlaylists();
    toast(`Created ${p.name}`);
    go(`#/playlist/${p.id}`);
  };
  const prog = refresh?.progress;
  return (
    <nav className="sidebar" aria-label="Main">
      <div className="brand">♪ Unified Player</div>
      <a href="#/library" className={route.kind === 'library' ? 'on' : ''}>📚 Library</a>
      <a href="#/queue" className={route.kind === 'queue' ? 'on' : ''}>☰ Queue</a>
      {backend.youtube && <a href="#/youtube" className={route.kind === 'youtube' ? 'on' : ''}>▶ YouTube Music</a>}
      <a href="#/settings" className={route.kind === 'settings' ? 'on' : ''}>⚙ Settings</a>

      <div className="side-section">
        <div className="side-head"><span>Playlists</span><button className="icon-btn" title="New playlist" aria-label="New playlist" onClick={newPlaylist}>＋</button></div>
        <div className="side-list">
          {playlists.length === 0 && <div className="muted small">No playlists yet</div>}
          {playlists.map((p) => (
            <a key={p.id} href={`#/playlist/${p.id}`} className={route.kind === 'playlist' && route.id === p.id ? 'on' : ''} title={`${p.trackCount} tracks · ${p.localCount} local · ${p.streamingCount} streaming`}>
              <span className="pl-name">{p.name}</span><span className="count">{p.trackCount}</span>
            </a>
          ))}
        </div>
      </div>

      <div className="side-section sources">
        <div className="side-head"><span>Sources</span></div>
        {providers.map((p) => (
          <div key={p.id} className="source-row" title={p.status}>
            <span className={`dot ${p.available ? 'ok' : 'bad'}`} />
            <span>{p.kind === 'local' ? '💾' : '☁'} {p.displayName}</span>
          </div>
        ))}
        <button className="btn small" onClick={startRefresh} disabled={refresh?.running}>
          {refresh?.running ? (prog && prog.total ? `Scanning ${prog.processed}/${prog.total}` : 'Refreshing…') : '⟳ Rescan library'}
        </button>
      </div>
    </nav>
  );
}

function Shell() {
  const [route, go] = useRoute();
  const { toasts, serverError } = useAppData();
  return (
    <div className="app">
      <Sidebar route={route} go={go} />
      <main className="main">
        {serverError && <div className="notice error">{serverError}</div>}
        {route.kind === 'library' && <LibraryView />}
        {route.kind === 'queue' && <QueueView />}
        {route.kind === 'settings' && <SettingsView />}
        {route.kind === 'youtube' && <YouTubeView />}
        {route.kind === 'playlist' && <PlaylistView key={route.id} id={route.id} onDeleted={() => go('#/library')} />}
      </main>
      <NowPlayingBar onOpenQueue={() => go(route.kind === 'queue' ? '#/library' : '#/queue')} />
      <div className="toasts" aria-live="polite">{toasts.map((t) => <div key={t.id} className="toast">{t.msg}</div>)}</div>
    </div>
  );
}

export default function App() {
  return (
    <AppDataProvider>
      <PlayerProvider>
        <Shell />
      </PlayerProvider>
    </AppDataProvider>
  );
}

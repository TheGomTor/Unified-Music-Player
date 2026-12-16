import { useEffect, useState } from 'react';
import { isGuideId, type GuideId } from '../guides/guides';

export type LibraryTab = 'playlists' | 'liked' | 'albums' | 'artists' | 'genres' | 'years' | 'folders' | 'songs' | 'removed';

export type Route =
  | { kind: 'home' }
  | { kind: 'search' }
  | { kind: 'library'; tab: LibraryTab | null }
  | { kind: 'album'; artist: string; album: string }
  | { kind: 'artist'; name: string }
  | { kind: 'genre'; name: string }
  | { kind: 'folder'; path: string }
  | { kind: 'years'; from: number; to: number }
  | { kind: 'playlist'; id: number }
  | { kind: 'smart'; id: string }
  | { kind: 'liked' }
  | { kind: 'duplicates' }
  | { kind: 'stats' }
  | { kind: 'radio'; tab: 'radio' | 'podcasts' }
  | { kind: 'podcast'; feed: string }
  | { kind: 'recap'; year: number }
  | { kind: 'queue' }
  | { kind: 'settings' }
  | { kind: 'youtube' }
  | { kind: 'spotify' }
  | { kind: 'tidal' }
  | { kind: 'soundcloud'; playlist?: number; user?: number }
  | { kind: 'audius'; playlist?: string; user?: string }
  | { kind: 'mixcloud'; user?: string }
  | { kind: 'guide'; id: GuideId };

const TABS: LibraryTab[] = ['playlists', 'liked', 'albums', 'artists', 'genres', 'years', 'folders', 'songs', 'removed'];
const dec = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

export function parseHash(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/');
  switch (parts[0]) {
    case 'search': return { kind: 'search' };
    case 'library': return { kind: 'library', tab: TABS.includes(parts[1] as LibraryTab) ? (parts[1] as LibraryTab) : null };
    case 'album': if (parts.length >= 3) return { kind: 'album', artist: dec(parts[1]), album: dec(parts.slice(2).join('/')) }; break;
    case 'artist': if (parts[1]) return { kind: 'artist', name: dec(parts.slice(1).join('/')) }; break;
    case 'folder': return { kind: 'folder', path: dec(parts.slice(1).join('/')) };
    case 'genre': if (parts[1]) return { kind: 'genre', name: dec(parts.slice(1).join('/')) }; break;
    case 'years': {
      const m = /^(\d{4})(?:-(\d{4}))?$/.exec(parts[1] ?? '');
      if (m) { const from = Number(m[1]); const to = m[2] ? Number(m[2]) : from; if (to >= from) return { kind: 'years', from, to }; }
      break;
    }
    case 'playlist': if (/^\d+$/.test(parts[1] ?? '')) return { kind: 'playlist', id: Number(parts[1]) }; break;
    case 'smart': if (parts[1]) return { kind: 'smart', id: dec(parts[1]) }; break;
    case 'liked': return { kind: 'liked' };
    case 'duplicates': return { kind: 'duplicates' };
    case 'stats': return { kind: 'stats' };
    case 'radio': return { kind: 'radio', tab: parts[1] === 'podcasts' ? 'podcasts' : 'radio' };
    case 'podcast': if (parts[1]) return { kind: 'podcast', feed: dec(parts.slice(1).join('/')) }; break;
    case 'recap': if (/^\d{4}$/.test(parts[1] ?? '')) return { kind: 'recap', year: Number(parts[1]) }; break;
    case 'queue': return { kind: 'queue' };
    case 'settings': return { kind: 'settings' };
    case 'youtube': return { kind: 'youtube' };
    case 'spotify': return { kind: 'spotify' };
    case 'tidal': return { kind: 'tidal' };
    case 'soundcloud':
      if (parts[1] === 'playlist' && /^\d+$/.test(parts[2] ?? '')) return { kind: 'soundcloud', playlist: Number(parts[2]) };
      if (parts[1] === 'user' && /^\d+$/.test(parts[2] ?? '')) return { kind: 'soundcloud', user: Number(parts[2]) };
      return { kind: 'soundcloud' };
    case 'mixcloud':
      if (parts[1] === 'user' && /^[\w.-]{1,64}$/.test(parts[2] ?? '')) return { kind: 'mixcloud', user: parts[2] };
      return { kind: 'mixcloud' };
    case 'audius':
      if (parts[1] === 'playlist' && /^[A-Za-z0-9]{1,24}$/.test(parts[2] ?? '')) return { kind: 'audius', playlist: parts[2] };
      if (parts[1] === 'user' && /^[A-Za-z0-9]{1,24}$/.test(parts[2] ?? '')) return { kind: 'audius', user: parts[2] };
      return { kind: 'audius' };
    case 'guide': if (isGuideId(parts[1] ?? '')) return { kind: 'guide', id: parts[1] as GuideId }; break;
  }
  return { kind: 'home' };
}

export const href = {
  home: () => '#/',
  search: () => '#/search',
  library: (tab?: LibraryTab) => (tab ? `#/library/${tab}` : '#/library'),
  album: (artist: string, album: string) => `#/album/${encodeURIComponent(artist)}/${encodeURIComponent(album)}`,
  artist: (name: string) => `#/artist/${encodeURIComponent(name)}`,
  folder: (path: string) => `#/folder/${path.split('/').map(encodeURIComponent).join('/')}`,
  genre: (name: string) => `#/genre/${encodeURIComponent(name)}`,
  years: (from: number, to = from) => (to === from ? `#/years/${from}` : `#/years/${from}-${to}`),
  playlist: (id: number) => `#/playlist/${id}`,
  smart: (id: string) => `#/smart/${encodeURIComponent(id)}`,
  liked: () => '#/liked',
  duplicates: () => '#/duplicates',
  stats: () => '#/stats',
  radio: (tab: 'radio' | 'podcasts' = 'radio') => (tab === 'podcasts' ? '#/radio/podcasts' : '#/radio'),
  podcast: (feed: string) => `#/podcast/${encodeURIComponent(feed)}`,
  recap: (year: number) => `#/recap/${year}`,
  queue: () => '#/queue',
  settings: () => '#/settings',
  youtube: () => '#/youtube',
  spotify: () => '#/spotify',
  tidal: () => '#/tidal',
  soundcloud: () => '#/soundcloud',
  soundcloudPlaylist: (id: number) => `#/soundcloud/playlist/${id}`,
  soundcloudUser: (id: number) => `#/soundcloud/user/${id}`,
  audius: () => '#/audius',
  mixcloud: () => '#/mixcloud',
  mixcloudUser: (u: string) => `#/mixcloud/user/${encodeURIComponent(u)}`,
  audiusPlaylist: (id: string) => `#/audius/playlist/${encodeURIComponent(id)}`,
  audiusUser: (id: string) => `#/audius/user/${encodeURIComponent(id)}`,
  guide: (id: GuideId) => `#/guide/${id}`,
};

export function go(h: string) { if (location.hash !== h) location.hash = h; }

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(location.hash));
  useEffect(() => {
    const on = () => setRoute(parseHash(location.hash));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

/** Back within the app when there is history, otherwise to a sensible parent. */
export function goBack(fallback = '#/') {
  if (history.length > 1) history.back(); else go(fallback);
}

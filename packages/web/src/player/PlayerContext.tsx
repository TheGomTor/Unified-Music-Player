import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { PlaybackEngine } from './engine';
import { PlayerController, type PlayerSnapshot } from './controller';
import { artworkUrl } from '../api';

const Ctx = createContext<PlayerController | null>(null);

export function PlayerProvider({ children }: { children: ReactNode }) {
  const controller = useMemo(() => {
    const engine = new PlaybackEngine(() => new Audio());
    return new PlayerController(engine, window.localStorage);
  }, []);
  useMediaSession(controller);
  return <Ctx.Provider value={controller}>{children}</Ctx.Provider>;
}

export function usePlayer(): PlayerController {
  const c = useContext(Ctx);
  if (!c) throw new Error('usePlayer outside PlayerProvider');
  return c;
}

export function usePlayerState(): PlayerSnapshot {
  const c = usePlayer();
  return useSyncExternalStore(c.subscribe, c.getSnapshot);
}

/** OS media keys / lock-screen controls via the Media Session API. */
function useMediaSession(c: PlayerController) {
  const s = useSyncExternalStore(c.subscribe, c.getSnapshot);
  const ms = typeof navigator !== 'undefined' ? navigator.mediaSession : undefined;
  useEffect(() => {
    if (!ms) return;
    const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
      ['play', () => c.play()], ['pause', () => c.pause()], ['nexttrack', () => c.next()], ['previoustrack', () => c.previous()],
      ['seekto', (d) => d.seekTime != null && c.seek(d.seekTime)],
    ];
    for (const [a, h] of handlers) { try { ms.setActionHandler(a, h); } catch { /* unsupported */ } }
  }, [c, ms]);
  const t = s.current;
  useEffect(() => {
    if (!ms) return;
    if (!t) { ms.metadata = null; return; }
    const art = artworkUrl(t, 512);
    ms.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: t.album, artwork: art ? [{ src: art, sizes: '512x512' }] : [] });
  }, [ms, t]);
  useEffect(() => {
    if (ms) ms.playbackState = s.engine.status === 'playing' ? 'playing' : s.engine.status === 'paused' ? 'paused' : 'none';
  }, [ms, s.engine.status]);
}

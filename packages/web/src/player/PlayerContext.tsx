import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { PlaybackEngine } from './engine';
import { PlayerController, type PlayerSnapshot } from './controller';
import { createMediaSession } from './mediaSession';
import { backend } from '../backend';

const Ctx = createContext<PlayerController | null>(null);

export function PlayerProvider({ children }: { children: ReactNode }) {
  const controller = useMemo(() => {
    // Every source resolves to a plain URL via the backend (server stream route, Android
    // content URI, Subsonic stream URL or a synthesized demo blob), so the engine stays source-agnostic.
    const engine = new PlaybackEngine(() => new Audio(), (t) => backend.streamUrl(t));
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

/** Lock-screen / notification / headset controls. */
function useMediaSession(c: PlayerController) {
  const s = useSyncExternalStore(c.subscribe, c.getSnapshot);
  const ms = useMemo(() => createMediaSession(), []);
  useEffect(() => {
    if (!ms) return;
    ms.setActionHandler('play', () => c.play());
    ms.setActionHandler('pause', () => c.pause());
    ms.setActionHandler('stop', () => c.pause());
    ms.setActionHandler('nexttrack', () => c.next());
    ms.setActionHandler('previoustrack', () => c.previous());
    ms.setActionHandler('seekto', (d) => { if (d.seekTime != null) c.seek(d.seekTime); });
  }, [c, ms]);
  const t = s.current;
  useEffect(() => {
    if (!ms) return;
    ms.setMetadata(t ? { title: t.title, artist: t.artist, album: t.album, artwork: backend.artworkUrl(t, 512) } : null);
  }, [ms, t]);
  const status = s.engine.status;
  useEffect(() => {
    // "loading" says nothing yet (restoring the queue at launch loads a song without playing it).
    // A song that errored or stopped still counts as "paused" while it's loaded; "none" only when nothing is.
    if (!ms || status === 'loading') return;
    ms.setPlaybackState(status === 'playing' ? 'playing' : t ? 'paused' : 'none');
  }, [ms, status, t]);
  // Keep the notification's progress bar in sync on state changes and every ~5 s.
  const duration = s.engine.duration ?? 0;
  const coarse = Math.floor(s.engine.currentTime / 5);
  useEffect(() => {
    if (ms && duration > 0) ms.setPositionState({ duration, position: c.getSnapshot().engine.currentTime });
  }, [ms, c, duration, coarse, status, t?.id]);
}

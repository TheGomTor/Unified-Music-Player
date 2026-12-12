import { MediaSession as NativeMediaSession } from '@capgo/capacitor-media-session';
import { isNativeApp } from '../backend/native';

export type Action = 'play' | 'pause' | 'previoustrack' | 'nexttrack' | 'seekto' | 'stop';
export interface Meta { title: string; artist: string; album: string; artwork: string | null }

/**
 * OS media controls (lock screen, notification, headset buttons).
 * In the Android app this goes through @capgo/capacitor-media-session, whose foreground
 * "mediaPlayback" service also keeps audio playing while the app is in the background.
 * In a browser it uses the standard Media Session API.
 */
export interface MediaSessionAdapter {
  setMetadata(m: Meta | null): void;
  setPlaybackState(s: 'playing' | 'paused' | 'none'): void;
  setPositionState(p: { duration: number; position: number }): void;
  setActionHandler(a: Action, h: ((d: { seekTime?: number | null }) => void) | null): void;
}

const ignore = (p: Promise<unknown> | undefined) => { p?.catch(() => {}); };

type PlaybackState = 'playing' | 'paused' | 'none';

/** How long after "playing" a "none" is held back (the service must reach startForeground first). */
export const NONE_HOLD_MS = 3000;

/**
 * Filters playback states sent to the native media-session plugin.
 * "playing" makes the plugin start its foreground service; "none" shortly afterwards makes it stop
 * that service before it called startForeground, which Android 12+ punishes by crashing the app
 * (ForegroundServiceDidNotStartInTimeException). So a "none" within NONE_HOLD_MS of "playing" is
 * delayed until then (and dropped if playback resumes), and repeated states are not resent.
 */
export function createPlaybackStateGate(
  send: (s: PlaybackState) => void,
  timers: { now: () => number; setTimeout: (fn: () => void, ms: number) => unknown; clearTimeout: (h: unknown) => void } = {
    now: Date.now, setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  },
) {
  let sent: PlaybackState | null = null;
  let playingSince = -Infinity;
  let pending: unknown = null;
  const emit = (s: PlaybackState) => {
    if (s === sent) return;
    if (s === 'playing' && sent !== 'playing' && sent !== 'paused') playingSince = timers.now();
    sent = s;
    send(s);
  };
  return (s: PlaybackState) => {
    if (pending !== null) { timers.clearTimeout(pending); pending = null; }
    const wait = playingSince + NONE_HOLD_MS - timers.now();
    if (s === 'none' && wait > 0) {
      pending = timers.setTimeout(() => { pending = null; emit('none'); }, wait);
      return;
    }
    emit(s);
  };
}

function nativeAdapter(): MediaSessionAdapter {
  const playbackState = createPlaybackStateGate((s) => ignore(NativeMediaSession.setPlaybackState({ playbackState: s })));
  return {
    setMetadata: (m) => ignore(NativeMediaSession.setMetadata(m
      ? { title: m.title, artist: m.artist, album: m.album, artwork: m.artwork ? [{ src: m.artwork, sizes: '512x512' }] : [] }
      : { title: '', artist: '', album: '', artwork: [] })),
    setPlaybackState: playbackState,
    setPositionState: (p) => ignore(NativeMediaSession.setPositionState({ duration: p.duration, position: p.position, playbackRate: 1 })),
    setActionHandler: (a, h) => ignore(NativeMediaSession.setActionHandler({ action: a }, h ? (d) => h({ seekTime: d.seekTime }) : null)),
  };
}

function webAdapter(): MediaSessionAdapter | null {
  const ms = typeof navigator !== 'undefined' ? navigator.mediaSession : undefined;
  if (!ms) return null;
  return {
    setMetadata: (m) => {
      ms.metadata = m ? new MediaMetadata({ title: m.title, artist: m.artist, album: m.album, artwork: m.artwork ? [{ src: m.artwork, sizes: '512x512' }] : [] }) : null;
    },
    setPlaybackState: (s) => { ms.playbackState = s; },
    setPositionState: (p) => { try { ms.setPositionState?.({ duration: p.duration, position: Math.min(p.position, p.duration), playbackRate: 1 }); } catch { /* invalid state */ } },
    setActionHandler: (a, h) => { try { ms.setActionHandler(a, h as MediaSessionActionHandler | null); } catch { /* unsupported action */ } },
  };
}

export function createMediaSession(): MediaSessionAdapter | null {
  return isNativeApp() ? nativeAdapter() : webAdapter();
}

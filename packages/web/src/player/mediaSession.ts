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

function nativeAdapter(): MediaSessionAdapter {
  return {
    setMetadata: (m) => ignore(NativeMediaSession.setMetadata(m
      ? { title: m.title, artist: m.artist, album: m.album, artwork: m.artwork ? [{ src: m.artwork, sizes: '512x512' }] : [] }
      : { title: '', artist: '', album: '', artwork: [] })),
    setPlaybackState: (s) => ignore(NativeMediaSession.setPlaybackState({ playbackState: s })),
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

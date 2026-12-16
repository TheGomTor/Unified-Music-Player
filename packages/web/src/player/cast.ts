import { useEffect, useState } from 'react';
import type { Track } from '@ump/core';
import type { EngineState, ExternalEvents, ExternalPlayer } from './engine';
import type { CastNative, CastSessionState } from '../backend/native';
import { logWarn } from '../log/errorLog';

/**
 * Casting (Google Cast: Chromecast, Google/Nest speakers, TVs with Chromecast built in). The queue stays in
 * Tunebridge; each song is sent to the device. Only songs the device can fetch can be cast: the phone's own songs
 * (served on the Wi-Fi by CastServer while casting) and Subsonic, Jellyfin and Plex songs (straight from the server). Spotify and
 * YouTube songs are skipped while casting (the controller's setCasting).
 */
export function castable(t: Track | null | undefined): boolean {
  return !!t && (t.providerId === 'local' || t.providerId === 'subsonic' || t.providerId === 'jellyfin' || t.providerId === 'emby' || t.providerId === 'funkwhale' || t.providerId === 'plex');
}

const MIME: Record<string, string> = {
  mp3: 'audio/mpeg', flac: 'audio/flac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', m4a: 'audio/mp4',
  mp4: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', webm: 'audio/webm',
};
/** A content type for the device (phone songs get theirs from the phone itself). */
export function castContentType(t: Track): string {
  return MIME[(t.format ?? '').toLowerCase().replace(/^\./, '')] ?? 'audio/mpeg';
}

/** The engine's player for songs while casting: hands them to the device and mirrors its state. */
export class CastPlayer implements ExternalPlayer {
  connected = false;
  // The device keeps its own volume (TV remote, or the volume slider behind the Cast button): never set it to ours.
  readonly controlsVolume = false;
  private events: ExternalEvents | null = null;
  /** Errors with no song playing (e.g. connecting failed). */
  onNotice: ((msg: string) => void) | null = null;

  constructor(private native: CastNative, private media: { url(t: Track): string; art(t: Track): string | null }) {
    void native.addListener('state', (s) => {
      if (!this.events) return;
      const p: Partial<Pick<EngineState, 'status' | 'currentTime' | 'duration'>> = {};
      if (s.status) p.status = s.status;
      if (s.time != null) p.currentTime = s.time;
      if (s.duration) p.duration = s.duration;
      this.events.state(p);
    });
    void native.addListener('ended', () => this.events?.ended());
    void native.addListener('error', ({ message }) => {
      logWarn('playback', `Casting: ${message}`);
      if (this.events) this.events.error(message); else this.onNotice?.(message);
    });
  }

  handles(t: Track) { return this.connected && castable(t); }

  load(t: Track, opts: { autoplay: boolean; startAt?: number }, events: ExternalEvents) {
    this.events = events;
    this.native.loadMedia({
      url: this.media.url(t), contentType: castContentType(t), title: t.title, artist: t.artist, album: t.album,
      art: this.media.art(t), durationSec: t.durationSec ?? null, startSec: opts.startAt ?? 0, play: opts.autoplay,
    }).catch((e) => { if (this.events === events) events.error(e instanceof Error ? e.message : String(e)); });
  }

  play() { void this.native.play().catch(() => {}); }
  pause() { void this.native.pause().catch(() => {}); }
  seek(sec: number) { void this.native.seek({ sec }).catch(() => {}); }
  stop() {
    this.events = null;
    if (this.connected) void this.native.stopMedia().catch(() => {});
  }
  setVolume() { /* see controlsVolume */ }
}

/** Follow the cast session: hand the queue to the device when one connects, and back to the phone when it ends. */
export function connectCast(native: CastNative, player: CastPlayer, controller: { setCasting(pred: ((t: Track) => boolean) | null): void }) {
  let connected = false;
  const apply = (state: CastSessionState) => {
    const on = state === 'connected';
    if (on === connected) return;
    connected = on;
    player.connected = on;
    controller.setCasting(on ? castable : null);
  };
  void native.addListener('session', (s) => apply(s.state));
  void native.status().then((s) => apply(s.state)).catch(() => {});
}

export interface CastStatus { available: boolean; state: CastSessionState; device: string | null }

/** The Cast button's state: available (Google Play services), connecting/connected and the device's name. */
export function useCastStatus(native: CastNative | null): CastStatus {
  const [st, setSt] = useState<CastStatus>({ available: false, state: 'none', device: null });
  useEffect(() => {
    if (!native) return;
    let alive = true;
    void native.status().then((s) => { if (alive) setSt(s); }).catch(() => {});
    const h = native.addListener('session', (s) => setSt((o) => ({ ...o, available: true, state: s.state, device: s.device })));
    // Play services can finish setting Cast up a moment after start-up.
    const t = setTimeout(() => { void native.status().then((s) => { if (alive) setSt(s); }).catch(() => {}); }, 3000);
    return () => { alive = false; clearTimeout(t); void h.then((x) => x.remove()); };
  }, [native]);
  return st;
}

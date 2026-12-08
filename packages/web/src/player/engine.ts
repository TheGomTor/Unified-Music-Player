import type { Track } from '@ump/core';

/**
 * Minimal subset of HTMLAudioElement the engine uses — lets tests inject a fake.
 */
export interface AudioLike {
  src: string;
  currentTime: number;
  readonly duration: number;
  volume: number;
  muted: boolean;
  readonly paused: boolean;
  preload: string;
  readonly buffered: { length: number; end(i: number): number };
  readonly error: { code: number; message?: string } | null;
  play(): Promise<void>;
  pause(): void;
  load(): void;
  removeAttribute(name: string): void;
  addEventListener(type: string, cb: (e: Event) => void): void;
  removeEventListener(type: string, cb: (e: Event) => void): void;
}

export type EngineStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'error';

export interface EngineState {
  status: EngineStatus;
  trackId: string | null;
  currentTime: number;
  duration: number | null;
  bufferedEnd: number;
  volume: number;
  muted: boolean;
  error: string | null;
}

type Listener = {
  state: (s: EngineState) => void;
  ended: (trackId: string) => void;
  error: (trackId: string, message: string) => void;
};

/**
 * Source-agnostic playback engine with **gapless preload**.
 *
 * Two audio elements alternate roles: `active` plays the current track while `standby`
 * preloads the next one. When the active track ends and the requested next track is the
 * preloaded one, the elements swap and playback starts immediately from an already-buffered
 * element (no network round-trip, no decoder spin-up gap).
 *
 * Every track — local file, demo stream or Subsonic — is just a URL to our server's
 * Range-capable `/api/tracks/:id/stream` endpoint, so the engine never branches on source.
 */
export class PlaybackEngine {
  private active: AudioLike;
  private standby: AudioLike;
  private activeTrack: Track | null = null;
  private standbyTrackId: string | null = null;
  private listeners: { [K in keyof Listener]: Set<Listener[K]> } = { state: new Set(), ended: new Set(), error: new Set() };
  private _state: EngineState = { status: 'idle', trackId: null, currentTime: 0, duration: null, bufferedEnd: 0, volume: 1, muted: false, error: null };
  /** Increments on every load so stale play() rejections are ignored. */
  private loadToken = 0;

  constructor(createAudio: () => AudioLike, private urlFor: (t: Track) => string = (t) => `/api/tracks/${encodeURIComponent(t.id)}/stream`) {
    this.active = createAudio();
    this.standby = createAudio();
    for (const a of [this.active, this.standby]) this.attach(a);
  }

  get state(): EngineState { return this._state; }
  get preloadedTrackId(): string | null { return this.standbyTrackId; }

  on<K extends keyof Listener>(ev: K, cb: Listener[K]): () => void {
    this.listeners[ev].add(cb);
    return () => this.listeners[ev].delete(cb);
  }

  private emit<K extends keyof Listener>(ev: K, ...args: Parameters<Listener[K]>) {
    for (const cb of this.listeners[ev]) (cb as (...a: unknown[]) => void)(...args);
  }

  private set(patch: Partial<EngineState>) {
    this._state = { ...this._state, ...patch };
    this.emit('state', this._state);
  }

  private attach(a: AudioLike) {
    const isActive = () => a === this.active && this.activeTrack !== null;
    const sync = () => {
      if (!isActive()) return;
      const d = a.duration;
      const b = a.buffered;
      this.set({
        currentTime: a.currentTime,
        duration: Number.isFinite(d) ? d : this.activeTrack?.durationSec ?? null,
        bufferedEnd: b.length ? b.end(b.length - 1) : 0,
      });
    };
    a.addEventListener('timeupdate', sync);
    a.addEventListener('durationchange', sync);
    a.addEventListener('progress', sync);
    a.addEventListener('loadedmetadata', sync);
    a.addEventListener('playing', () => { if (isActive()) this.set({ status: 'playing', error: null }); });
    a.addEventListener('waiting', () => { if (isActive() && !a.paused) this.set({ status: 'loading' }); });
    a.addEventListener('pause', () => { if (isActive() && this._state.status !== 'error' && this._state.status !== 'idle') this.set({ status: 'paused' }); });
    a.addEventListener('ended', () => { if (isActive()) this.emit('ended', this.activeTrack!.id); });
    a.addEventListener('error', () => {
      if (a === this.standby) { this.standbyTrackId = null; return; } // failed preload: retry on demand
      if (!isActive()) return;
      const msg = describeMediaError(a.error);
      this.set({ status: 'error', error: msg });
      this.emit('error', this.activeTrack!.id, msg);
    });
  }

  /** Load a track into the active slot, reusing the preloaded element when possible. */
  load(track: Track, opts: { autoplay?: boolean; startAt?: number } = {}): void {
    const autoplay = opts.autoplay ?? true;
    const token = ++this.loadToken;
    const old = this.active;
    const reuse = this.standbyTrackId === track.id;
    if (reuse) {
      // Gapless path: swap roles; the standby element is already buffered.
      this.active = this.standby;
      this.standby = old;
      this.standbyTrackId = null;
    }
    old.pause();
    if (old !== this.active) this.clearSlot(old);
    // Record ownership BEFORE touching the element so any (even synchronous) events are attributed correctly.
    this.activeTrack = track;
    this.set({ status: autoplay ? 'loading' : 'paused', trackId: track.id, currentTime: opts.startAt ?? 0, duration: track.durationSec, bufferedEnd: 0, error: null });
    this.active.volume = this._state.volume;
    this.active.muted = this._state.muted;
    if (!reuse) {
      this.active.src = this.urlFor(track);
      this.active.preload = 'auto';
      this.active.load();
      if (this._state.status === 'error') return;
    }
    if (opts.startAt) this.active.currentTime = opts.startAt;
    if (autoplay) this.playActive(token);
  }

  /** Preload the next track on the standby element (null clears it). */
  preload(track: Track | null): void {
    if (!track) { this.clearSlot(this.standby); this.standbyTrackId = null; return; }
    if (this.standbyTrackId === track.id) return;
    this.standbyTrackId = track.id;
    this.standby.preload = 'auto';
    this.standby.src = this.urlFor(track);
    this.standby.load();
  }

  private clearSlot(a: AudioLike) {
    a.pause();
    a.removeAttribute('src');
    a.load();
  }

  private playActive(token: number) {
    this.active.play().catch((e: Error) => {
      if (token !== this.loadToken) return; // superseded by a newer load
      if (e?.name === 'AbortError') return;
      if (e?.name === 'NotAllowedError') { this.set({ status: 'paused' }); return; } // autoplay policy: wait for user gesture
      this.set({ status: 'error', error: e?.message ?? 'playback failed' });
    });
  }

  play(): void {
    if (!this.activeTrack) return;
    if (this._state.status === 'error') { this.load(this.activeTrack, { startAt: this.active.currentTime }); return; }
    this.playActive(this.loadToken);
  }

  pause(): void { this.active.pause(); }

  toggle(): void { if (this.active.paused) this.play(); else this.pause(); }

  seek(sec: number): void {
    if (!this.activeTrack) return;
    const d = this._state.duration;
    const t = Math.max(0, d ? Math.min(sec, Math.max(0, d - 0.05)) : sec);
    this.active.currentTime = t;
    this.set({ currentTime: t });
  }

  setVolume(v: number): void {
    const vol = Math.min(1, Math.max(0, v));
    this.active.volume = vol;
    this.standby.volume = vol;
    this.set({ volume: vol, muted: vol === 0 ? this._state.muted : false });
    this.active.muted = this._state.muted;
  }

  setMuted(m: boolean): void {
    this.active.muted = m;
    this.standby.muted = m;
    this.set({ muted: m });
  }

  /** Stop and unload everything (queue cleared / ended). */
  stop(): void {
    this.loadToken++;
    this.clearSlot(this.active);
    this.clearSlot(this.standby);
    this.standbyTrackId = null;
    this.activeTrack = null;
    this.set({ status: 'idle', trackId: null, currentTime: 0, duration: null, bufferedEnd: 0, error: null });
  }

  /** Stop at the end of the queue but keep the last track loaded (rewound). */
  finish(): void {
    this.active.pause();
    this.active.currentTime = 0;
    this.set({ status: 'paused', currentTime: 0 });
  }
}

export function describeMediaError(err: { code: number; message?: string } | null): string {
  const codes: Record<number, string> = {
    1: 'playback aborted',
    2: 'network error while streaming',
    3: 'could not decode audio',
    4: 'source unavailable or format not supported by this browser',
  };
  return (err && (codes[err.code] ?? err.message)) || 'unknown playback error';
}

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

/** Callbacks an external player reports through. */
export interface ExternalEvents {
  state(patch: Partial<Pick<EngineState, 'status' | 'currentTime' | 'duration' | 'error'>>): void;
  ended(): void;
  error(message: string): void;
}

/**
 * A player for tracks our <audio> elements must not play (YouTube: its own visible IFrame player).
 * The engine hands such tracks over and mirrors the player's state, so the queue, controls and
 * auto-advance work the same for every source.
 */
export interface ExternalPlayer {
  handles(track: Track): boolean;
  load(track: Track, opts: { autoplay: boolean; startAt?: number }, events: ExternalEvents): void;
  play(): void;
  pause(): void;
  seek(sec: number): void;
  stop(): void;
  setVolume(volume: number, muted: boolean): void;
  /** The track will play next: get ready (e.g. connect to the app that plays it) so the change is quick. */
  prepare?(track: Track): void;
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
 * The one exception is tracks an ExternalPlayer handles (YouTube), which it hands over.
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
  private externals: ExternalPlayer[] = [];
  /** The external player of the active track (when externalActive). */
  private external: ExternalPlayer | null = null;
  /** The active track is played by the external player. */
  private externalActive = false;

  constructor(createAudio: () => AudioLike, private urlFor: (t: Track) => string = (t) => `/api/tracks/${encodeURIComponent(t.id)}/stream`) {
    this.active = createAudio();
    this.standby = createAudio();
    for (const a of [this.active, this.standby]) this.attach(a);
  }

  get state(): EngineState { return this._state; }
  get preloadedTrackId(): string | null { return this.standbyTrackId; }

  /** Players for tracks our <audio> elements can't play (YouTube's visible player, the Spotify app). */
  addExternalPlayer(p: ExternalPlayer) { this.externals.push(p); }
  /** @deprecated single-player form, kept for tests: replaces every external player. */
  setExternalPlayer(p: ExternalPlayer | null) { this.externals = p ? [p] : []; }
  private externalFor(track: Track | null | undefined): ExternalPlayer | null {
    return (track && this.externals.find((p) => p.handles(track))) || null;
  }
  /** Whether a track is played by an external player instead of our audio elements. */
  isExternal(track: Track | null | undefined): boolean { return this.externalFor(track) !== null; }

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
    const isActive = () => a === this.active && this.activeTrack !== null && !this.externalActive;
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
    const ext = this.externalFor(track);
    if (ext) {
      if (this.externalActive && this.external !== ext) this.external?.stop();
      this.external = ext;
      this.externalActive = true;
      this.clearSlot(this.active);
      this.activeTrack = track;
      this.set({ status: autoplay ? 'loading' : 'paused', trackId: track.id, currentTime: opts.startAt ?? 0, duration: track.durationSec, bufferedEnd: 0, error: null });
      this.external!.setVolume(this._state.volume, this._state.muted);
      this.external!.load(track, { autoplay, startAt: opts.startAt }, this.externalEvents(token, track.id));
      return;
    }
    if (this.externalActive) { this.externalActive = false; this.external?.stop(); }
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

  private externalEvents(token: number, trackId: string): ExternalEvents {
    const live = () => token === this.loadToken && this.externalActive;
    return {
      state: (patch) => { if (live()) this.set(patch.status && patch.status !== 'error' ? { error: null, ...patch } : patch); },
      ended: () => { if (live()) this.emit('ended', trackId); },
      error: (message) => { if (live()) { this.set({ status: 'error', error: message }); this.emit('error', trackId, message); } },
    };
  }

  /** Preload the next track on the standby element (null clears it). External tracks aren't preloaded. */
  preload(track: Track | null): void {
    if (track && this.isExternal(track)) { this.externalFor(track)?.prepare?.(track); track = null; }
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
    if (this.externalActive) { this.external!.play(); return; }
    if (this._state.status === 'error') { this.load(this.activeTrack, { startAt: this.active.currentTime }); return; }
    this.playActive(this.loadToken);
  }

  pause(): void { if (this.externalActive) this.external!.pause(); else this.active.pause(); }

  toggle(): void {
    const playing = this.externalActive ? this._state.status === 'playing' || this._state.status === 'loading' : !this.active.paused;
    if (playing) this.pause(); else this.play();
  }

  seek(sec: number): void {
    if (!this.activeTrack) return;
    const d = this._state.duration;
    const t = Math.max(0, d ? Math.min(sec, Math.max(0, d - 0.05)) : sec);
    if (this.externalActive) this.external!.seek(t); else this.active.currentTime = t;
    this.set({ currentTime: t });
  }

  setVolume(v: number): void {
    const vol = Math.min(1, Math.max(0, v));
    this.active.volume = vol;
    this.standby.volume = vol;
    this.set({ volume: vol, muted: vol === 0 ? this._state.muted : false });
    this.active.muted = this._state.muted;
    for (const p of this.externals) p.setVolume(vol, this._state.muted);
  }

  setMuted(m: boolean): void {
    this.active.muted = m;
    this.standby.muted = m;
    this.set({ muted: m });
    for (const p of this.externals) p.setVolume(this._state.volume, m);
  }

  /** Stop and unload everything (queue cleared / ended). */
  stop(): void {
    this.loadToken++;
    if (this.externalActive) { this.externalActive = false; this.external?.stop(); }
    this.clearSlot(this.active);
    this.clearSlot(this.standby);
    this.standbyTrackId = null;
    this.activeTrack = null;
    this.set({ status: 'idle', trackId: null, currentTime: 0, duration: null, bufferedEnd: 0, error: null });
  }

  /** Stop at the end of the queue but keep the last track loaded (rewound). */
  finish(): void {
    if (this.externalActive) { this.external!.pause(); this.external!.seek(0); }
    else { this.active.pause(); this.active.currentTime = 0; }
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

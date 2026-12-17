import {
  DEFAULT_SOUND, crossfadeSeconds, fadeInGain, fadeOutGain, needsProcessing, replayGainFactor, type SoundSettings, type Track,
} from '@ump/core';
import type { SoundProcessor } from './soundGraph';
import { logWarn } from '../log/errorLog';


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
  playbackRate?: number;
  defaultPlaybackRate?: number;
  preservesPitch?: boolean;
}

/** Live radio: no saved spots and no resuming from the buffer. */
const isLiveStream = (t: Track) => t.providerId === 'radio';

/** Below this level (dBFS) a song counts as silent, for "skip silence". */
const SILENCE_DB = -60;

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
  /** Playback speed, where the player supports it. */
  setSpeed?(speed: number): void;
  /** Whether setVolume has any effect (false for Spotify, whose app has its own volume). Default true. */
  readonly controlsVolume?: boolean;
  /** Whose audio the phone's equalizer must reach while this player plays ('spotify', 'youtube'). */
  readonly effectsTarget?: string;
  /**
   * The player can keep playing its song, fading out, while our next song starts (a two-sided crossfade at the end of
   * its song). Needs a working setVolume. Not YouTube: its player has to stay on screen with its own song.
   */
  readonly overlapEnd?: boolean;
  /** False when the player can't jump within a song (TIDAL's embed). Default true. */
  readonly canSeek?: boolean;
}

/**
 * The phone's own equalizer (Android audio effects) for players whose sound we can't route through Web Audio:
 * attached to the Spotify app's audio session, or to the whole phone's output for YouTube's player.
 */
export interface ExternalEffects {
  /** Whose audio to equalize now; null while our own elements play (they use Web Audio). */
  setTarget(target: string | null): void;
  setEq(s: SoundSettings): void;
  /** Whether the equalizer can reach this target's audio on this phone. */
  supports(target: string): boolean;
}

/** Which sound options can change a track's playback (they're hidden in Now Playing when they can't). */
export interface SoundSupport {
  /** Mono, balance, skip silence and the levelling compressor (Web Audio on our own elements). */
  effects: boolean;
  /** The equalizer: Web Audio on our own elements, the phone's equalizer for Spotify/YouTube where it can reach them. */
  eq: boolean;
  /** Volume levelling (ReplayGain needs only our element's volume). */
  levelling: boolean;
  crossfade: boolean;
  speed: boolean;
  /** The sleep timer can fade the volume out (else it just stops). */
  fade: boolean;
}

export interface EngineOptions {
  /** Sound processing (EQ etc.), created only when a setting needs it. */
  processor?: () => SoundProcessor | null;
  /** The phone's equalizer for Spotify and YouTube (Android app only). */
  externalEffects?: ExternalEffects;
  /** Whether a URL is same-origin (only those can be processed). */
  sameOrigin?: (url: string) => boolean;
  now?: () => number;
  /** Timer for crossfade steps (tests pass a fake). */
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (id: unknown) => void;
  /**
   * Plays a URL the element can't play by itself (e.g. an HLS list through hls.js): returns how to let go of it, or
   * null to set the element's src as usual.
   */
  attachStream?: (el: AudioLike, url: string) => (() => void) | null;
}

const defaultSameOrigin = (url: string) => {
  try {
    if (/^(blob|data):/.test(url)) return true;
    const base = typeof location !== 'undefined' ? location.href : 'http://localhost/';
    return new URL(url, base).origin === new URL(base).origin;
  } catch { return false; }
};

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

  private sound: SoundSettings = DEFAULT_SOUND;
  private processor: SoundProcessor | null = null;
  private standbyTrack: Track | null = null;
  /** The song fading out during a crossfade. */
  private xfadeFromTrack: Track | null = null;
  /** Per-element fade (crossfade), 0..1. */
  private fades = new Map<AudioLike, number>();
  /** Fades everything (sleep timer), 0..1. */
  private masterFade = 1;
  private xfade: { from: AudioLike; to: AudioLike; dur: number; start: number; timer: unknown; pending?: Track | null } | null = null;
  /** No crossfade into the next song (e.g. the sleep timer stops after this one). */
  crossfadeBlocked = false;
  /** The next song when an external player plays it (not preloaded): our song fades out before it. */
  private nextExternal: Track | null = null;
  /** One-sided fades at a change between our songs and Spotify/YouTube: ours fades out, or in. */
  private outro: { el: AudioLike; track: Track | null; dur: number; start: number; timer: unknown; pending?: Track | null } | null = null;
  private intro: { el: AudioLike; dur: number; start: number; timer: unknown } | null = null;
  /** The external song that just ended by itself, so the next song of ours can fade in. */
  private endedExternal: Track | null = null;
  /** Fades on external players' volume (crossfade at a change of source), 0..1. */
  private extFades = new Map<ExternalPlayer, number>();
  private extRamp: { p: ExternalPlayer; dir: 'in' | 'out'; dur: number; start: number; timer: unknown } | null = null;
  /** The external player reported its end early to crossfade into our next song (overlapEnd). */
  private extEnding: ExternalPlayer | null = null;
  /** Skip silence: heard sound since this song started; when the trailing silence started. */
  private heard = false;
  private silentSince: number | null = null;
  /** "ended" was already reported for this load (skip silence / crossfade report it early). */
  private endedSent = false;
  private opts: Required<Omit<EngineOptions, 'processor' | 'externalEffects' | 'attachStream'>> & Pick<EngineOptions, 'processor' | 'externalEffects' | 'attachStream'>;
  /** Elements playing through attachStream, and how to let go. */
  private streams = new Map<AudioLike, () => void>();

  constructor(private createAudio: () => AudioLike, private urlFor: (t: Track) => string = (t) => `/api/tracks/${encodeURIComponent(t.id)}/stream`, opts: EngineOptions = {}) {
    this.opts = {
      processor: opts.processor,
      externalEffects: opts.externalEffects,
      attachStream: opts.attachStream,
      sameOrigin: opts.sameOrigin ?? defaultSameOrigin,
      now: opts.now ?? (() => Date.now()),
      setInterval: opts.setInterval ?? ((fn, ms) => setInterval(fn, ms)),
      clearInterval: opts.clearInterval ?? ((id) => clearInterval(id as ReturnType<typeof setInterval>)),
    };
    this.active = createAudio();
    this.standby = createAudio();
    for (const a of [this.active, this.standby]) this.attach(a);
  }

  // ---------- sound ----------

  get soundSettings(): SoundSettings { return this.sound; }

  /** Apply sound settings (EQ, crossfade, levelling, mono/balance, speed, skip silence). */
  setSound(s: SoundSettings): void {
    this.sound = s;
    if (needsProcessing(s) && !this.processor && this.opts.processor) this.processor = this.opts.processor();
    this.processor?.apply(s);
    // Route what's playing now when it can be processed (same-origin only).
    this.routeCurrent();
    for (const a of [this.active, this.standby]) { this.applySpeed(a); this.updateVolume(a); }
    for (const p of this.externals) p.setSpeed?.(s.speed);
    this.opts.externalEffects?.setEq(s);
  }

  /** Whether the processing graph is needed: a sound setting, or the visualizer reading the sound. */
  private wantsGraph(): boolean { return needsProcessing(this.sound) || this.visualizing > 0; }
  private visualizing = 0;

  /**
   * The visualizer is showing: route our own same-origin songs through Web Audio so their sound can be read.
   * Returns a function that ends it. Routing stays (a browser rule), which changes nothing you hear.
   */
  startVisualizing(): () => void {
    this.visualizing++;
    if (!this.processor && this.opts.processor) { this.processor = this.opts.processor(); this.processor?.apply(this.sound); }
    this.routeCurrent();
    let done = false;
    return () => { if (!done) { done = true; this.visualizing--; } };
  }

  /** Whether the visualizer can show this song's sound: our own element with a same-origin address. */
  canVisualize(track: Track | null | undefined): boolean {
    return Boolean(track && this.opts.processor && !this.externalFor(track) && this.opts.sameOrigin(this.urlFor(track)));
  }

  /** The playing song's spectrum (0–255 per bin) or waveform; false when it can't be read now. */
  readSpectrum(out: Uint8Array<ArrayBuffer>): boolean {
    return !this.externalActive && !!this.processor?.readSpectrum?.(this.active, out);
  }
  readWave(out: Uint8Array<ArrayBuffer>): boolean {
    return !this.externalActive && !!this.processor?.readWave?.(this.active, out);
  }

  private routeCurrent() {
    if (!this.processor || !this.wantsGraph()) return;
    if (this.activeTrack && !this.externalActive && this.active.src && this.opts.sameOrigin(this.active.src)) {
      if (this.processor.route(this.active)) this.updateVolume(this.active);
    }
    if (this.standbyTrackId && this.standby.src && this.opts.sameOrigin(this.standby.src)) {
      if (this.processor.route(this.standby)) this.updateVolume(this.standby);
    }
  }

  /** Fade everything to `f` (0..1): the sleep timer's fade-out. */
  setMasterFade(f: number): void {
    this.masterFade = Math.min(1, Math.max(0, f));
    for (const a of [this.active, this.standby]) this.updateVolume(a);
    for (const p of this.externals) this.extVolume(p);
  }

  /** The song an element is playing (for its ReplayGain). */
  private trackOf(a: AudioLike): Track | null {
    if (this.outro?.el === a) return this.outro.track;
    if (a === this.active) return this.externalActive ? null : this.activeTrack;
    return this.xfade?.from === a ? this.xfadeFromTrack : this.standbyTrack;
  }

  private updateVolume(a: AudioLike) {
    const routed = this.processor?.isRouted(a) ?? false;
    const base = this._state.muted ? 0 : this._state.volume * this.masterFade * (this.fades.get(a) ?? 1);
    const t = this.trackOf(a);
    if (routed) {
      a.volume = 1;
      this.processor!.setGain(a, base * replayGainFactor(t, this.sound, true));
    } else {
      a.volume = Math.min(1, Math.max(0, base * replayGainFactor(t, this.sound, false)));
    }
  }
  private applySpeed(a: AudioLike) {
    if (a.playbackRate === undefined) return;
    a.preservesPitch = true;
    a.defaultPlaybackRate = this.sound.speed;
    a.playbackRate = this.sound.speed;
  }

  /**
   * Make an element ready for a URL: processing needs a routed element and works for same-origin URLs
   * only, and a routed element can't play other origins, so a plain element is swapped in for those.
   */
  private elementFor(slot: 'active' | 'standby', url: string): AudioLike {
    let el = this[slot];
    const same = this.opts.sameOrigin(url);
    if (this.processor?.isRouted(el) && !same) {
      const fresh = this.createAudio();
      this.attach(fresh);
      this.clearSlot(el);
      this.fades.delete(el);
      this[slot] = el = fresh;
    }
    if (same && this.processor && this.wantsGraph()) this.processor.route(el);
    this.applySpeed(el);
    return el;
  }

  get state(): EngineState { return this._state; }
  get preloadedTrackId(): string | null { return this.standbyTrackId; }

  /** Players for tracks our <audio> elements can't play (YouTube's visible player, the Spotify app). */
  addExternalPlayer(p: ExternalPlayer, opts: { first?: boolean } = {}) {
    if (opts.first) this.externals.unshift(p); else this.externals.push(p);
    // A song this player handles was loaded before it was added (e.g. the song restored at start-up): hand it over.
    if (this.activeTrack && !this.externalActive && p.handles(this.activeTrack)) {
      const st = this._state;
      this.load(this.activeTrack, { autoplay: st.status === 'playing' || st.status === 'loading', startAt: st.currentTime || undefined });
    }
    if (this.standbyTrack && p.handles(this.standbyTrack)) this.preload(this.standbyTrack);
  }
  /** @deprecated single-player form, kept for tests: replaces every external player. */
  setExternalPlayer(p: ExternalPlayer | null) { this.externals = p ? [p] : []; }
  private externalFor(track: Track | null | undefined): ExternalPlayer | null {
    return (track && this.externals.find((p) => p.handles(track))) || null;
  }
  /** What the sound settings can do for a track's playback. */
  soundSupport(track: Track): SoundSupport {
    const ext = this.externalFor(track);
    if (ext) {
      const eq = !!ext.effectsTarget && !!this.opts.externalEffects?.supports(ext.effectsTarget);
      // Crossfade only where the player's own song fades too (Spotify inside Tunebridge); YouTube, TIDAL and Mixcloud
      // songs can't be faded, so the option isn't offered for them.
      return { effects: false, eq, levelling: false, crossfade: ext.overlapEnd === true, speed: typeof ext.setSpeed === 'function', fade: ext.controlsVolume !== false };
    }
    const effects = this.opts.sameOrigin(this.urlFor(track));
    return { effects, eq: effects, levelling: effects || track.replayGainDb != null, crossfade: true, speed: true, fade: true };
  }

  /** Whether a track is played by an external player instead of our audio elements. */
  isExternal(track: Track | null | undefined): boolean { return this.externalFor(track) !== null; }
  /** Whether the track's player can jump within it (all but TIDAL's embed). */
  canSeek(track: Track | null | undefined): boolean { return this.externalFor(track)?.canSeek !== false; }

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
    a.addEventListener('timeupdate', () => { sync(); if (isActive()) this.watchEnd(a); });
    a.addEventListener('durationchange', sync);
    a.addEventListener('progress', sync);
    a.addEventListener('loadedmetadata', sync);
    a.addEventListener('playing', () => { if (isActive()) this.set({ status: 'playing', error: null }); });
    a.addEventListener('waiting', () => { if (isActive() && !a.paused) this.set({ status: 'loading' }); });
    a.addEventListener('pause', () => { if (isActive() && this._state.status !== 'error' && this._state.status !== 'idle') this.set({ status: 'paused' }); });
    a.addEventListener('ended', () => {
      if (isActive() && !this.endedSent) { this.endedSent = true; this.emit('ended', this.activeTrack!.id); }
    });
    a.addEventListener('error', () => {
      if (a === this.standby) { this.standbyTrackId = null; return; } // failed preload: retry on demand
      if (!isActive()) return;
      // A station that refuses our fresh-connection mark: play its plain address instead.
      if (this.liveBust && this.activeTrack && isLiveStream(this.activeTrack)) {
        this.plainLive.add(this.liveBust);
        this.liveBust = null;
        this.load(this.activeTrack, { autoplay: this._state.status !== 'paused' });
        return;
      }
      const msg = describeMediaError(a.error);
      // What the player itself said, where it stopped and what the file is: the plain message above can't tell
      // a file the phone's player can't handle from one that breaks at a certain point.
      const t = this.activeTrack!;
      logWarn('playback', `${t.title}: player error details`, `${mediaErrorDetails(a, t.format)}\n${t.id}`);
      this.set({ status: 'error', error: msg });
      this.emit('error', this.activeTrack!.id, msg);
    });
  }

  /** Stations that failed with the fresh-connection mark, so they get their plain address. */
  private plainLive = new Set<string>();
  /** Plain address of the station now loaded with the mark (null when none). */
  private liveBust: string | null = null;

  /**
   * The address to load. A station gets a mark that changes every time, so the WebView can't hand back audio it kept
   * from an earlier connection to the same address (which starts where that one started, not at what's on now).
   */
  private liveUrl(track: Track): string {
    const url = this.urlFor(track);
    this.liveBust = null;
    if (!isLiveStream(track) || this.plainLive.has(url) || url.startsWith('blob:') || url.startsWith('data:')) return url;
    this.liveBust = url;
    const [base, hash] = url.split('#', 2);
    return `${base}${base.includes('?') ? '&' : '?'}ump_live=${this.opts.now().toString(36)}${hash !== undefined ? `#${hash}` : ''}`;
  }

  /** Load a track into the active slot, reusing the preloaded element when possible. */
  load(track: Track, opts: { autoplay?: boolean; startAt?: number } = {}): void {
    // A radio station is live: it always starts at the live point, never at a saved spot.
    if (isLiveStream(track) && opts.startAt) opts = { ...opts, startAt: undefined };
    const autoplay = opts.autoplay ?? true;
    const token = ++this.loadToken;
    const ext = this.externalFor(track);
    this.endIntro();
    const fadeInFrom = !ext && this.externalActive ? this.endedExternal : null;
    const ending = this.extEnding;
    this.extEnding = null;
    this.endedExternal = null;
    this.nextExternal = null;
    if (ext) {
      this.opts.externalEffects?.setTarget(ext.effectsTarget ?? null);
      if (this.externalActive && this.external !== ext) this.external?.stop();
      this.external = ext;
      this.externalActive = true;
      this.clearSlot(this.active);
      this.activeTrack = track;
      this.set({ status: autoplay ? 'loading' : 'paused', trackId: track.id, currentTime: opts.startAt ?? 0, duration: track.durationSec, bufferedEnd: 0, error: null });
      // Coming from our song while it fades out: fade the external player in over the same time.
      if (this.outro && ext.controlsVolume !== false) this.startExtRamp(ext, 'in', this.outro.dur);
      else if (this.extRamp?.p === ext) this.endExtRamp();
      this.extVolume(ext);
      this.external!.setSpeed?.(this.sound.speed);
      this.external!.load(track, { autoplay, startAt: opts.startAt }, this.externalEvents(token, track.id, ext));
      return;
    }
    this.endOutro();
    this.opts.externalEffects?.setTarget(null);
    const xsIn = fadeInFrom && autoplay && !this.crossfadeBlocked ? crossfadeSeconds(this.sound, fadeInFrom, track) : 0;
    if (this.externalActive) {
      this.externalActive = false;
      const p = this.external!;
      // It reported its end early (overlapEnd): it keeps playing and fades out while ours fades in.
      if (ending === p && xsIn > 0) this.startExtRamp(p, 'out', xsIn * 1000);
      else p.stop();
    }
    this.endedSent = false;
    this.heard = false;
    this.silentSince = null;
    const old = this.active;
    const reuse = this.standbyTrackId === track.id;
    const fading = reuse && this.xfade !== null && this.xfade.from === old && this.xfade.to === this.standby;
    if (!fading) this.cancelCrossfade();
    if (reuse) {
      // Gapless path: swap roles; the standby element is already buffered.
      this.active = this.standby;
      this.standby = old;
      this.standbyTrackId = null;
      this.standbyTrack = null;
    }
    if (fading) {
      // Crossfade: the old song keeps fading out on the standby element until the fade ends.
      this.xfadeFromTrack = this.activeTrack;
    } else {
      old.pause();
      if (old !== this.active) this.clearSlot(old);
    }
    // Record ownership BEFORE touching the element so any (even synchronous) events are attributed correctly.
    this.activeTrack = track;
    this.set({ status: autoplay ? 'loading' : 'paused', trackId: track.id, currentTime: opts.startAt ?? 0, duration: track.durationSec, bufferedEnd: 0, error: null });
    this.active.muted = this._state.muted;
    if (!reuse) {
      const url = this.liveUrl(track);
      this.elementFor('active', url);
      this.fades.delete(this.active);
      this.active.preload = 'auto';
      this.setSource(this.active, url);
      if (this._state.status === 'error') return;
    }
    this.updateVolume(this.active);
    if (fading && !this.active.paused) {
      // Already playing (fading in): no "playing" event will come.
      this.set({ status: 'playing', currentTime: this.active.currentTime });
      return;
    }
    if (opts.startAt) this.active.currentTime = opts.startAt;
    // Coming from a Spotify/YouTube song that ended by itself: fade ours in.
    if (xsIn > 0) this.startIntro(xsIn);
    if (autoplay) this.playActive(token);
  }

  private externalEvents(token: number, trackId: string, p: ExternalPlayer): ExternalEvents {
    const live = () => token === this.loadToken && this.externalActive;
    return {
      state: (patch) => {
        if (!live()) return;
        this.set(patch.status && patch.status !== 'error' ? { error: null, ...patch } : patch);
        this.watchExternalEnd(p, trackId);
      },
      ended: () => { if (live() && this.extEnding !== p) { this.endedExternal = this.activeTrack; this.emit('ended', trackId); } },
      error: (message) => { if (live()) { this.set({ status: 'error', error: message }); this.emit('error', trackId, message); } },
    };
  }

  /** Preload the next track on the standby element (null clears it). External tracks aren't preloaded. */
  preload(track: Track | null): void {
    this.nextExternal = track && this.isExternal(track) ? track : null;
    if (track && this.isExternal(track)) { this.externalFor(track)?.prepare?.(track); track = null; }
    if (track && isLiveStream(track)) track = null; // a station is connected when it starts, so it's live
    // Our previous song is still fading out on the standby element: preload once it's done.
    if (this.outro && this.outro.el === this.standby) { this.outro.pending = track; return; }
    // The standby element is still fading out the previous song: preload once the fade is over.
    if (this.xfade && this.xfade.from === this.standby) { this.xfade.pending = track; return; }
    if (!track) { this.clearSlot(this.standby); this.standbyTrackId = null; this.standbyTrack = null; return; }
    if (this.standbyTrackId === track.id) return;
    this.standbyTrackId = track.id;
    this.standbyTrack = track;
    const url = this.urlFor(track);
    this.elementFor('standby', url);
    this.fades.delete(this.standby);
    this.standby.preload = 'auto';
    this.setSource(this.standby, url);
    this.updateVolume(this.standby);
  }

  // ---------- crossfade & skip silence ----------

  /** Called on every time update of the active song: start a crossfade or skip trailing silence. */
  private watchEnd(a: AudioLike) {
    if (this.endedSent || a.paused) return;
    const d = a.duration;
    if (!Number.isFinite(d) || d <= 0) return;
    const left = d - a.currentTime;
    const next = this.standbyTrackId ? this.standbyTrack : null;
    const xs = this.crossfadeBlocked ? 0 : crossfadeSeconds(this.sound, this.activeTrack, next);
    if (xs > 0 && left <= xs && !this.xfade) { this.startCrossfade(xs); return; }
    // Next is a Spotify/YouTube song: fade ours out while it starts.
    const xo = this.crossfadeBlocked || next || !this.nextExternal ? 0 : crossfadeSeconds(this.sound, this.activeTrack, this.nextExternal);
    if (xo > 0 && left <= xo && !this.xfade && !this.outro) { this.startOutro(xo); return; }
    if (!this.sound.skipSilence || !this.processor?.isRouted(a)) return;
    const lvl = this.processor.levelDb(a);
    if (lvl === null) return;
    const silent = lvl < SILENCE_DB;
    if (!silent) { this.heard = true; this.silentSince = null; return; }
    // Leading silence: jump ahead until the song starts.
    if (!this.heard && a.currentTime < 20) { a.currentTime = Math.min(d - 1, a.currentTime + 0.5); return; }
    // Trailing silence (last 15 s or 10 %): move on once it's lasted over a second.
    if (this.heard && left < Math.max(15, d * 0.1)) {
      const now = this.opts.now();
      this.silentSince ??= now;
      if (now - this.silentSince < 1200) return;
      if (next && !this.crossfadeBlocked && this.sound.crossfade.seconds > 0) this.startCrossfade(Math.min(3, this.sound.crossfade.seconds));
      else { this.endedSent = true; this.emit('ended', this.activeTrack!.id); }
    }
  }

  private startCrossfade(dur: number) {
    const from = this.active, to = this.standby;
    if (!this.activeTrack || !this.standbyTrackId) return;
    this.fades.set(to, 0);
    this.updateVolume(to);
    to.currentTime = 0;
    to.play().catch(() => {});
    this.processor?.resume();
    const timer = this.opts.setInterval(() => this.stepCrossfade(), 50);
    this.xfade = { from, to, dur: dur * 1000 / this.sound.speed, start: this.opts.now(), timer };
    this.endedSent = true;
    // The queue moves on now; loading the next song reuses the element that is fading in.
    this.emit('ended', this.activeTrack.id);
  }

  private stepCrossfade() {
    const x = this.xfade;
    if (!x) return;
    const p = (this.opts.now() - x.start) / x.dur;
    this.fades.set(x.from, fadeOutGain(p));
    this.fades.set(x.to, fadeInGain(p));
    this.updateVolume(x.from);
    this.updateVolume(x.to);
    if (p >= 1) this.endCrossfade();
  }

  /**
   * One-sided fade-out before a Spotify/YouTube song: our song moves to the standby element and fades out
   * there while the queue moves on and the external player starts.
   */
  private startOutro(dur: number) {
    if (!this.activeTrack) return;
    const el = this.active;
    this.active = this.standby;
    this.standby = el;
    this.clearSlot(this.active);
    this.standbyTrackId = null;
    this.standbyTrack = null;
    const timer = this.opts.setInterval(() => this.stepOutro(), 50);
    this.outro = { el, track: this.activeTrack, dur: dur * 1000 / this.sound.speed, start: this.opts.now(), timer };
    this.endedSent = true;
    this.emit('ended', this.activeTrack.id);
  }

  private stepOutro() {
    const o = this.outro;
    if (!o) return;
    const p = (this.opts.now() - o.start) / o.dur;
    this.fades.set(o.el, fadeOutGain(p));
    this.updateVolume(o.el);
    if (p >= 1) this.endOutro();
  }

  private endOutro() {
    const o = this.outro;
    if (!o) return;
    this.opts.clearInterval(o.timer);
    this.outro = null;
    this.fades.delete(o.el);
    if (o.el !== this.active) this.clearSlot(o.el);
    this.updateVolume(o.el);
    if (o.pending !== undefined) this.preload(o.pending);
  }

  /** An external player's volume: ours times its crossfade fade. */
  private extVolume(p: ExternalPlayer) {
    p.setVolume(this._state.volume * this.masterFade * (this.extFades.get(p) ?? 1), this._state.muted);
  }

  /**
   * The external song is about to end and our next song is ready: report the end early so ours starts, while the
   * external song keeps playing and fades out (load() starts the fade). Only for players that allow it (overlapEnd).
   */
  private watchExternalEnd(p: ExternalPlayer, trackId: string) {
    if (!p.overlapEnd || p.controlsVolume === false || this.extEnding || this.crossfadeBlocked) return;
    const { status, currentTime, duration } = this._state;
    if (status !== 'playing' || !duration || !this.standbyTrackId || !this.standbyTrack) return;
    const xs = crossfadeSeconds(this.sound, this.activeTrack, this.standbyTrack);
    if (xs <= 0 || duration - currentTime > xs) return;
    this.extEnding = p;
    this.endedExternal = this.activeTrack;
    this.emit('ended', trackId);
  }

  /** Fades an external player in (after our song) or out (before ours); a fade-out stops it at the end. */
  private startExtRamp(p: ExternalPlayer, dir: 'in' | 'out', dur: number) {
    this.endExtRamp();
    this.extFades.set(p, dir === 'in' ? fadeInGain(0) : 1);
    this.extVolume(p);
    const timer = this.opts.setInterval(() => this.stepExtRamp(), 50);
    this.extRamp = { p, dir, dur, start: this.opts.now(), timer };
  }

  private stepExtRamp() {
    const r = this.extRamp;
    if (!r) return;
    const f = Math.min(1, (this.opts.now() - r.start) / r.dur);
    this.extFades.set(r.p, r.dir === 'in' ? fadeInGain(f) : fadeOutGain(f));
    this.extVolume(r.p);
    if (f >= 1) this.endExtRamp();
  }

  private endExtRamp() {
    const r = this.extRamp;
    if (!r) return;
    this.opts.clearInterval(r.timer);
    this.extRamp = null;
    // A finished (or cut short) fade-out stops the player, unless it's playing the current song again.
    if (r.dir === 'out' && !(this.externalActive && this.external === r.p)) r.p.stop();
    this.extFades.delete(r.p);
    this.extVolume(r.p);
  }

  /** One-sided fade-in after a Spotify/YouTube song that ended. */
  private startIntro(dur: number) {
    const el = this.active;
    this.fades.set(el, fadeInGain(0));
    this.updateVolume(el);
    const timer = this.opts.setInterval(() => this.stepIntro(), 50);
    this.intro = { el, dur: dur * 1000 / this.sound.speed, start: this.opts.now(), timer };
  }

  private stepIntro() {
    const i = this.intro;
    if (!i) return;
    const p = (this.opts.now() - i.start) / i.dur;
    this.fades.set(i.el, fadeInGain(p));
    this.updateVolume(i.el);
    if (p >= 1) this.endIntro();
  }

  private endIntro() {
    const i = this.intro;
    if (!i) return;
    this.opts.clearInterval(i.timer);
    this.intro = null;
    this.fades.delete(i.el);
    this.updateVolume(i.el);
  }

  /** The fade is over: stop the old song and preload what's next. */
  private endCrossfade() {
    const x = this.xfade;
    if (!x) return;
    this.opts.clearInterval(x.timer);
    this.xfade = null;
    this.xfadeFromTrack = null;
    this.fades.delete(x.to);
    this.fades.delete(x.from);
    this.updateVolume(x.to);
    if (x.from !== this.active) {
      this.clearSlot(x.from);
      if (x.from === this.standby) { this.standbyTrackId = null; this.standbyTrack = null; }
    }
    if (x.pending !== undefined) this.preload(x.pending);
  }

  /** Something else happened mid-fade (skip, pause, stop): end it at once. */
  private cancelCrossfade() {
    const x = this.xfade;
    if (!x) return;
    this.opts.clearInterval(x.timer);
    this.xfade = null;
    this.xfadeFromTrack = null;
    for (const el of [x.from, x.to]) {
      this.fades.delete(el);
      if (el !== this.active) el.pause();
      this.updateVolume(el);
    }
    if (x.from !== this.active) {
      this.clearSlot(x.from);
      if (x.from === this.standby) { this.standbyTrackId = null; this.standbyTrack = null; }
    }
  }

  /** Points an element at a URL: through attachStream when it takes the URL, else the element's own src. */
  private setSource(a: AudioLike, url: string) {
    this.detachStream(a);
    const release = this.opts.attachStream?.(a, url) ?? null;
    if (release) { this.streams.set(a, release); return; }
    a.src = url;
    a.load();
  }

  private detachStream(a: AudioLike) {
    const release = this.streams.get(a);
    if (release) { this.streams.delete(a); release(); }
  }

  private clearSlot(a: AudioLike) {
    this.detachStream(a);
    a.pause();
    a.removeAttribute('src');
    a.load();
  }

  private playActive(token: number) {
    this.processor?.resume();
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
    // Resuming a paused station: reconnect, so it plays what's on now instead of the buffered audio from when it paused.
    if (isLiveStream(this.activeTrack) && this._state.status !== 'playing' && this._state.status !== 'loading') {
      this.load(this.activeTrack, { autoplay: true });
      return;
    }
    this.playActive(this.loadToken);
  }

  pause(): void {
    this.endOutro();
    this.endIntro();
    this.endExtRamp();
    if (this.externalActive) { this.external!.pause(); return; }
    if (this.xfade) this.endCrossfadeNow();
    this.active.pause();
  }

  /** Pausing mid-fade: drop the old song and keep the new one at full volume. */
  private endCrossfadeNow() {
    const x = this.xfade!;
    x.from.pause();
    this.endCrossfade();
  }

  toggle(): void {
    const playing = this.externalActive ? this._state.status === 'playing' || this._state.status === 'loading' : !this.active.paused;
    if (playing) this.pause(); else this.play();
  }

  seek(sec: number): void {
    if (!this.activeTrack) return;
    const d = this._state.duration;
    const t = Math.max(0, d ? Math.min(sec, Math.max(0, d - 0.05)) : sec);
    if (this.externalActive) this.external!.seek(t);
    else {
      if (this.xfade) this.endCrossfadeNow();
      this.endIntro();
      this.active.currentTime = t;
      this.endedSent = false;
      this.silentSince = null;
    }
    this.set({ currentTime: t });
  }

  setVolume(v: number): void {
    const vol = Math.min(1, Math.max(0, v));
    this.set({ volume: vol, muted: vol === 0 ? this._state.muted : false });
    this.active.muted = this._state.muted;
    for (const a of [this.active, this.standby]) this.updateVolume(a);
    for (const p of this.externals) this.extVolume(p);
  }

  setMuted(m: boolean): void {
    this.active.muted = m;
    this.standby.muted = m;
    this.set({ muted: m });
    for (const a of [this.active, this.standby]) this.updateVolume(a);
    for (const p of this.externals) this.extVolume(p);
  }

  /** Stop and unload everything (queue cleared / ended). */
  stop(): void {
    this.loadToken++;
    this.cancelCrossfade();
    this.endOutro();
    this.endIntro();
    this.nextExternal = null;
    this.endedExternal = null;
    this.endExtRamp();
    this.extEnding = null;
    this.opts.externalEffects?.setTarget(null);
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

/** The player's own error text, position, buffered parts and states, for the error log. */
export function mediaErrorDetails(
  a: { error: { code: number; message?: string } | null; currentTime: number; duration: number; readyState?: number; networkState?: number; buffered?: { length: number; start?(i: number): number; end(i: number): number } },
  format?: string | null,
): string {
  const n = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : String(x));
  const parts = [`code ${a.error?.code ?? '?'}`];
  if (a.error?.message) parts.push(`"${a.error.message}"`);
  parts.push(`at ${n(a.currentTime)} of ${n(a.duration)} s`);
  const ranges: string[] = [];
  for (let i = 0; a.buffered && i < a.buffered.length && i < 5; i++) ranges.push(`${a.buffered.start ? n(a.buffered.start(i)) : "?"}-${n(a.buffered.end(i))}`);
  if (ranges.length) parts.push(`buffered ${ranges.join(', ')}`);
  if (a.readyState != null) parts.push(`ready ${a.readyState}, network ${a.networkState ?? '?'}`);
  if (format) parts.push(`file ${format}`);
  return parts.join(' · ');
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

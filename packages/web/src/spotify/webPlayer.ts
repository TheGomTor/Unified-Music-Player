import { isSpotifyTrack, type Track } from '@ump/core';
import type { PluginListenerHandle } from '@capacitor/core';
import type { SpotifyPlayerState } from '../backend/native';
import { SpotifyExternalPlayer, type SpotifyRemote } from './externalPlayer';
import { logError, logWarn } from '../log/errorLog';

/**
 * Spotify inside Tunebridge, without the Spotify app: Spotify's official Web Playback SDK running in our WebView
 * (Spotify Premium, the "streaming" permission, and Widevine DRM, which Android's WebView provides and Capacitor
 * allows). Audio is decoded by Spotify's own SDK; nothing is extracted. Off by default (Settings › Spotify) and only
 * offered after the in-app test passes, since Spotify documents the SDK for browsers, not app WebViews.
 */

export const SPOTIFY_SDK_URL = 'https://sdk.scdn.co/spotify-player.js';
const API = 'https://api.spotify.com/v1';
const IN_APP_KEY = 'ump.spotifyInApp.v1';
const READY_TIMEOUT_MS = 20_000;

export function isSpotifyInAppOn(): boolean {
  try { return localStorage.getItem(IN_APP_KEY) === '1'; } catch { return false; }
}
const inAppSubs = new Set<() => void>();
export function setSpotifyInApp(on: boolean) {
  try { localStorage.setItem(IN_APP_KEY, on ? '1' : '0'); } catch { /* ignore */ }
  for (const cb of inAppSubs) cb();
}
export function subscribeSpotifyInApp(cb: () => void) { inAppSubs.add(cb); return () => { inAppSubs.delete(cb); }; }

// The parts of Spotify's SDK we use (https://developer.spotify.com/documentation/web-playback-sdk/reference).
interface SdkState {
  paused: boolean;
  position: number;
  duration: number;
  track_window: { current_track: { uri: string; linked_from?: { uri: string | null } } | null };
}
interface SdkPlayer {
  connect(): Promise<boolean>;
  disconnect(): void;
  addListener(ev: 'ready' | 'not_ready', cb: (d: { device_id: string }) => void): boolean;
  addListener(ev: 'player_state_changed', cb: (s: SdkState | null) => void): boolean;
  addListener(ev: 'initialization_error' | 'authentication_error' | 'account_error' | 'playback_error', cb: (e: { message: string }) => void): boolean;
  pause(): Promise<void>;
  resume(): Promise<void>;
  seek(ms: number): Promise<void>;
  setVolume(v: number): Promise<void>;
  activateElement?(): Promise<void>;
  /** The state right now. player_state_changed only fires on changes (start, pause, skip), so its position doesn't move while a song plays. */
  getCurrentState?(): Promise<SdkState | null>;
}
interface SdkGlobal { Player: new (o: { name: string; getOAuthToken: (cb: (t: string) => void) => void; volume?: number }) => SdkPlayer }
declare global {
  interface Window { Spotify?: SdkGlobal; onSpotifyWebPlaybackSDKReady?: () => void }
}

export type TokenSource = () => Promise<{ token: string | null; playbackScopes: boolean }>;

/** Why in-app playback can't work, in plain words; `step` says which check failed (for the test and the error log). */
export class SpotifyWebError extends Error {
  constructor(message: string, readonly step: 'drm' | 'signin' | 'sdk' | 'account' | 'device' | 'play') { super(message); }
}

let sdkLoading: Promise<SdkGlobal> | null = null;
function loadSdk(): Promise<SdkGlobal> {
  if (window.Spotify) return Promise.resolve(window.Spotify);
  return sdkLoading ??= new Promise<SdkGlobal>((resolve, reject) => {
    const t = setTimeout(() => { sdkLoading = null; reject(new SpotifyWebError('Couldn\'t load Spotify\'s player. Check the internet connection.', 'sdk')); }, READY_TIMEOUT_MS);
    window.onSpotifyWebPlaybackSDKReady = () => { clearTimeout(t); resolve(window.Spotify!); };
    const s = document.createElement('script');
    s.src = SPOTIFY_SDK_URL;
    s.async = true;
    s.onerror = () => { clearTimeout(t); sdkLoading = null; reject(new SpotifyWebError('Couldn\'t load Spotify\'s player. Check the internet connection.', 'sdk')); };
    document.head.appendChild(s);
  });
}

/** Whether this WebView offers Widevine, the DRM Spotify's player needs. */
export async function hasWidevine(): Promise<boolean> {
  if (!navigator.requestMediaKeySystemAccess) return false;
  try {
    await navigator.requestMediaKeySystemAccess('com.widevine.alpha', [{
      initDataTypes: ['cenc'],
      audioCapabilities: [{ contentType: 'audio/mp4; codecs="mp4a.40.2"' }],
    }]);
    return true;
  } catch { return false; }
}

/**
 * The Web Playback SDK behind the same small interface as the App Remote plugin, so SpotifyExternalPlayer's queue,
 * seeking and end-of-song logic is reused unchanged. Our WebView becomes a Spotify Connect device ("Tunebridge");
 * songs are started on it with the Web API.
 */
export class SpotifyWebDriver implements SpotifyRemote {
  private player: SdkPlayer | null = null;
  private deviceId: string | null = null;
  private connecting: Promise<void> | null = null;
  private stateCbs = new Set<(s: SpotifyPlayerState) => void>();
  private disconnectCbs = new Set<() => void>();

  constructor(private tokens: TokenSource, private fetchFn: typeof fetch = (...a) => fetch(...a)) {}

  private async token(): Promise<string> {
    const t = await this.tokens().catch((e) => { throw new SpotifyWebError((e as Error).message, 'signin'); });
    if (!t.token) throw new SpotifyWebError('Sign in to Spotify in Settings to play Spotify songs.', 'signin');
    if (!t.playbackScopes) throw new SpotifyWebError('Spotify needs a new sign-in to allow playing inside Tunebridge. Sign out and sign in to Spotify again in Settings.', 'signin');
    return t.token;
  }

  get device() { return this.deviceId; }

  /** Loads the SDK and waits until our device is ready. Shared by every caller while it runs. */
  async connect(): Promise<void> {
    if (this.player && this.deviceId) return;
    this.connecting ??= (async () => {
      if (!(await hasWidevine())) throw new SpotifyWebError('This phone\'s WebView doesn\'t offer the DRM (Widevine) that Spotify\'s player needs.', 'drm');
      await this.token();
      const sdk = await loadSdk();
      const player = new sdk.Player({
        name: 'Tunebridge',
        getOAuthToken: (cb) => { this.token().then(cb, (e) => logWarn('spotify', `In-app player: ${(e as Error).message}`)); },
        volume: 1,
      });
      this.player = player;
      const ready = new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new SpotifyWebError('Spotify\'s player didn\'t start in time.', 'device')), READY_TIMEOUT_MS);
        const fail = (step: SpotifyWebError['step'], text: string) => (e: { message: string }) => {
          const err = new SpotifyWebError(`${text} (${e.message})`, step);
          logError('spotify', `In-app player: ${err.message}`);
          clearTimeout(timer);
          reject(err);
        };
        player.addListener('initialization_error', fail('drm', 'Spotify\'s player can\'t run in this app on this phone'));
        player.addListener('authentication_error', fail('signin', 'Spotify didn\'t accept the sign-in for playing'));
        player.addListener('account_error', fail('account', 'Playing inside Tunebridge needs Spotify Premium'));
        player.addListener('ready', ({ device_id }) => { clearTimeout(timer); resolve(device_id); });
      });
      player.addListener('playback_error', (e) => logWarn('spotify', `In-app player: ${e.message}`));
      player.addListener('not_ready', () => {
        logWarn('spotify', `In-app player went offline${document.visibilityState === 'hidden' ? ' (page hidden)' : ''}`);
        this.deviceId = null; for (const cb of this.disconnectCbs) cb();
      });
      player.addListener('player_state_changed', (s) => {
        const st = toState(s);
        if (st) for (const cb of this.stateCbs) cb(st);
      });
      if (!(await player.connect())) throw new SpotifyWebError('Spotify\'s player couldn\'t connect.', 'device');
      this.deviceId = await ready;
    })().catch((e) => {
      this.player?.disconnect();
      this.player = null;
      this.deviceId = null;
      throw e;
    }).finally(() => { this.connecting = null; });
    return this.connecting;
  }

  private async api(method: string, path: string, body?: unknown) {
    const f = this.fetchFn;
    const res = await f(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${await this.token()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 404) { this.deviceId = null; throw Object.assign(new SpotifyWebError('Spotify lost Tunebridge\'s player', 'device'), { code: 'NOT_CONNECTED' }); }
    if (res.status === 403) throw new SpotifyWebError('Spotify refused to play here (Spotify Premium is needed).', 'account');
    if (!res.ok) throw new SpotifyWebError(`Spotify answered ${res.status}`, 'play');
  }

  /** Plays a song on our device (the Web API starts it; the SDK then reports its state). */
  async play(o: { uri: string }) {
    await this.connect();
    await this.player?.activateElement?.().catch(() => {});
    await this.api('PUT', `/me/player/play?device_id=${encodeURIComponent(this.deviceId!)}`, { uris: [o.uri] });
  }
  async pause() { await this.player?.pause(); }
  async resume() { if (!this.player) await this.connect(); await this.player!.resume(); }
  async seekTo(o: { ms: number }) { await this.player?.seek(o.ms); }
  async setVolume(v: number) { await this.player?.setVolume(Math.max(0, Math.min(1, v))).catch(() => {}); }
  async disconnect() { this.player?.disconnect(); this.player = null; this.deviceId = null; }
  /** Asks the SDK where it is now (its events only report changes). */
  async currentState(): Promise<SpotifyPlayerState | null> {
    return toState((await this.player?.getCurrentState?.().catch(() => null)) ?? null);
  }

  addListener(event: 'playerState', cb: (s: SpotifyPlayerState) => void): Promise<PluginListenerHandle>;
  addListener(event: 'disconnected', cb: () => void): Promise<PluginListenerHandle>;
  addListener(event: 'authRedirect', cb: (d: { url: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: string, cb: (...a: any[]) => void): Promise<PluginListenerHandle> {
    const set: Set<(...a: any[]) => void> | null = event === 'playerState' ? this.stateCbs : event === 'disconnected' ? this.disconnectCbs : null;
    set?.add(cb);
    return Promise.resolve({ remove: async () => { set?.delete(cb); } });
  }
}

/** The SDK's state as the App Remote plugin reports it. A relinked song reports the song we asked for. */
export function toState(s: SdkState | null): SpotifyPlayerState | null {
  const cur = s?.track_window?.current_track;
  if (!s || !cur) return null;
  return { uri: cur.linked_from?.uri ?? cur.uri, paused: s.paused, positionMs: s.position, durationMs: s.duration };
}

/** The Spotify adapter on top of the Web Playback SDK: used for Spotify songs while "Play inside Tunebridge" is on. */
export class SpotifyInAppPlayer extends SpotifyExternalPlayer {
  // The sound comes out of our WebView: our volume works, and the phone's equalizer reaches it like YouTube's player.
  readonly controlsVolume = true;
  readonly effectsTarget = 'youtube';
  // One SDK player can fade out its song while ours starts (two-sided crossfade into our songs).
  readonly overlapEnd = true;

  constructor(private driver: SpotifyWebDriver, private enabled: () => boolean = isSpotifyInAppOn) {
    super(driver, async () => 'web');
  }
  handles(t: Track) { return isSpotifyTrack(t) && this.enabled(); }
  setVolume(volume: number, muted: boolean) { void this.driver.setVolume(muted ? 0 : volume); }

  // Finding out why Spotify stops when Tunebridge leaves the screen: note when the app was hidden and
  // whether a pause was ours, and log a pause that came from elsewhere.
  private pauseAskedAt = 0;
  private hiddenAt: number | null = null;
  private watching = false;
  private watchVisibility() {
    if (this.watching || typeof document === 'undefined') return;
    this.watching = true;
    document.addEventListener('umphidden', () => { this.hiddenAt = Date.now(); });
    document.addEventListener('umpvisible', () => { this.hiddenAt = null; });
  }
  pause() { this.pauseAskedAt = Date.now(); super.pause(); }
  private stateUri: string | null = null;
  onState(s: SpotifyPlayerState) {
    this.watchVisibility();
    this.stateUri = s.uri;
    const wasPlaying = this.last !== null && !this.last.paused;
    super.onState(s);
    if (wasPlaying && s.paused && Date.now() - this.pauseAskedAt > 3000 && s.positionMs > 0 && s.positionMs < s.durationMs - 3000) {
      const where = this.hiddenAt !== null ? `${Math.round((Date.now() - this.hiddenAt) / 1000)} s after Tunebridge left the screen` : 'while Tunebridge was on screen';
      logWarn('spotify', `In-app player: Spotify paused by itself at ${Math.round(s.positionMs / 1000)} s, ${where}`);
      if (this.resumeOwnPauses && this.hiddenAt !== null) void this.resumeLater(this.pauseAskedAt);
    } else if (!s.paused) this.resumes = 0;
  }

  /**
   * Tunebridge 2: a pause Spotify made by itself while Tunebridge was out of sight (a call taking the sound, mostly) is
   * undone: once any call has ended (checked every 3 s, up to 2 h), unless the user paused or something else started
   * meanwhile. At most 3 times in a row without playing in between, so a pause that keeps coming back is left alone.
   */
  resumeOwnPauses = false;
  inCall: () => Promise<boolean> = async () => false;
  private resumes = 0;
  private async resumeLater(askedAt: number) {
    if (this.resumes >= 3) { logWarn('spotify', 'In-app player: paused by itself again; not starting it a 4th time'); return; }
    this.resumes++;
    const song = this.stateUri;
    const still = () => this.pauseAskedAt === askedAt && this.last !== null && this.last.paused && song !== null && this.stateUri === song;
    const started = Date.now();
    let waitedForCall = false;
    await new Promise((r) => setTimeout(r, 300));
    while (still() && Date.now() - started < 2 * 3600_000) {
      let calling = false;
      try { calling = await this.inCall(); } catch { calling = false; }
      if (!calling) break;
      waitedForCall = true;
      await new Promise((r) => setTimeout(r, 3000));
    }
    if (!still()) return;
    logWarn('spotify', `In-app player: started Spotify again${waitedForCall ? ' after the call ended' : ''}`);
    this.play();
  }
}

export interface InAppTestStep { label: string; ok: boolean; detail?: string }

/**
 * The proof of concept, run from Settings: checks each requirement in order and plays a few seconds of a song.
 * Success means in-app playback works on this phone; any failure names the step and Spotify's reason.
 */
export async function testSpotifyInApp(driver: SpotifyWebDriver, tokens: TokenSource, pickUri: () => Promise<string | null>): Promise<{ ok: boolean; steps: InAppTestStep[] }> {
  const steps: InAppTestStep[] = [];
  const step = (label: string, ok: boolean, detail?: string) => { steps.push({ label, ok, detail }); return ok; };
  const done = (ok: boolean) => {
    const text = steps.map((s) => `${s.ok ? 'OK' : 'FAILED'} ${s.label}${s.detail ? `: ${s.detail}` : ''}`).join(' · ');
    (ok ? logWarn : logError)('spotify', `In-app playback test ${ok ? 'passed' : 'failed'}: ${text}`);
    return { ok, steps };
  };
  if (!step('Widevine DRM in this app', await hasWidevine())) return done(false);
  const t = await tokens().catch(() => ({ token: null, playbackScopes: false }));
  if (!step('Signed in to Spotify', !!t.token, t.token ? undefined : 'Sign in to Spotify above first')) return done(false);
  if (!step('Sign-in allows playing', t.playbackScopes, t.playbackScopes ? undefined : 'Sign out and sign in to Spotify again')) return done(false);
  try { await driver.connect(); step('Spotify\'s player started', true); } catch (e) { step('Spotify\'s player started', false, (e as Error).message); return done(false); }
  const uri = await pickUri().catch(() => null);
  if (!step('Found a song to try', !!uri)) return done(false);
  let heard = 0;
  let seen: SpotifyPlayerState | null = null;
  const note = (s: SpotifyPlayerState | null) => {
    if (!s) return;
    seen = s;
    if (!s.paused && s.uri === uri) heard = Math.max(heard, s.positionMs);
  };
  const sub = await driver.addListener('playerState', note);
  try {
    await driver.play({ uri: uri! });
    const start = Date.now();
    while (heard < 2000 && Date.now() - start < 15_000) {
      await new Promise((r) => setTimeout(r, 500));
      note(await driver.currentState());
    }
    const last = seen as SpotifyPlayerState | null;
    const why = !last ? 'Spotify never reported the song starting'
      : last.uri !== uri ? 'Spotify reported a different song'
      : last.paused ? `the song stayed paused at ${Math.round(last.positionMs / 1000)} s (the phone may have blocked the sound)`
      : `the song didn't move past ${Math.round(last.positionMs / 1000)} s`;
    step('Song played inside Tunebridge', heard >= 2000, heard >= 2000 ? `${Math.round(heard / 1000)} s heard` : `Within 15 s ${why}`);
  } catch (e) {
    step('Song played inside Tunebridge', false, (e as Error).message);
  } finally {
    await sub.remove();
    await driver.pause().catch(() => {});
  }
  return done(steps.every((s) => s.ok));
}

let shared: SpotifyWebDriver | null = null;
/** One SDK player per app: the queue's adapter and the Settings test share it. */
export function sharedSpotifyDriver(tokens: TokenSource): SpotifyWebDriver {
  return shared ??= new SpotifyWebDriver(tokens);
}

import {
  LastfmClient, ListenBrainzClient, ScrobbleError, cleanScrobbleQueue, flushScrobbles, makeScrobble, librefmClient,
  type Scrobble, type ScrobbleSenders, type ScrobbleService,
} from '@ump/core';
import type { KeyValueStore } from './kv';
import type { SecretStore } from './device';
import type { ScrobbleSource, ScrobbleStatus } from './types';

/** Keystore keys: none of these ever go to IndexedDB or a backup. */
export const LASTFM_KEY_SECRET = 'lastfm.apiKey';
export const LASTFM_SECRET_SECRET = 'lastfm.secret';
export const LASTFM_SESSION_SECRET = 'lastfm.session';
export const LASTFM_TOKEN_SECRET = 'lastfm.pendingToken';
export const LISTENBRAINZ_TOKEN_SECRET = 'listenbrainz.token';
export const LIBREFM_SESSION_SECRET = 'librefm.session';
export const LIBREFM_TOKEN_SECRET = 'librefm.pendingToken';
const SETTINGS = 'settings.scrobble.v1';
const QUEUE = 'scrobble.queue.v1';
/** Retry what's queued this often while the app runs. */
const RETRY_MS = 10 * 60_000;
const SERVICE_NAME: Record<ScrobbleService, string> = { lastfm: 'Last.fm', listenbrainz: 'ListenBrainz', librefm: 'Libre.fm' };

interface Settings { lastfmUser: string | null; listenbrainzUser: string | null; librefmUser: string | null; includeSpotify: boolean; lastError: string | null; lastSent: string | null }
const DEFAULTS: Settings = { lastfmUser: null, listenbrainzUser: null, librefmUser: null, includeSpotify: true, lastError: null, lastSent: null };

export interface ScrobbleDeps {
  kv: KeyValueStore;
  secrets: SecretStore;
  fetch?: typeof fetch;
  now?: () => number;
  lastfmBase?: string;
  listenbrainzBase?: string;
  librefmBase?: string;
  log?: (message: string) => void;
}

/**
 * Last.fm + ListenBrainz scrobbling on the phone. Plays wait in a queue (kv, no secrets) and are sent in
 * batches when added, at start-up, when the phone comes back online and every 10 minutes while some wait.
 */
export class ScrobbleManager implements ScrobbleSource {
  private settings: Settings = { ...DEFAULTS };
  private queue: Scrobble[] = [];
  private loaded: Promise<void>;
  private flushing: Promise<void> | null = null;
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastfmConfigured = false;
  private waiting = false;
  private waitingLibre = false;

  constructor(private deps: ScrobbleDeps) {
    this.loaded = this.load();
  }

  private async load() {
    const [s, q, key, token, libreToken] = await Promise.all([
      this.deps.kv.get<Partial<Settings>>(SETTINGS),
      this.deps.kv.get<unknown>(QUEUE),
      this.deps.secrets.get(LASTFM_KEY_SECRET).catch(() => null),
      this.deps.secrets.get(LASTFM_TOKEN_SECRET).catch(() => null),
      this.deps.secrets.get(LIBREFM_TOKEN_SECRET).catch(() => null),
    ]);
    this.settings = { ...DEFAULTS, ...(s ?? {}) };
    this.queue = cleanScrobbleQueue(q);
    this.lastfmConfigured = !!key;
    this.waiting = !!token && !this.settings.lastfmUser;
    this.waitingLibre = !!libreToken && !this.settings.librefmUser;
  }

  /** Starts retrying in the background (the app calls this once). */
  start() {
    void this.loaded.then(() => this.flush());
    if (typeof window !== 'undefined') window.addEventListener('online', () => { void this.flush(); });
    this.timer ??= setInterval(() => { if (this.queue.length) void this.flush(); }, RETRY_MS);
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }

  subscribe(cb: () => void) { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; }
  private changed() { for (const cb of this.listeners) cb(); }
  private now() { return (this.deps.now ?? Date.now)(); }
  private saveSettings() { return this.deps.kv.set(SETTINGS, this.settings); }
  private saveQueue() { return this.deps.kv.set(QUEUE, this.queue); }

  async status(): Promise<ScrobbleStatus> {
    await this.loaded;
    return {
      lastfm: { user: this.settings.lastfmUser, configured: this.lastfmConfigured, waiting: this.waiting },
      listenbrainz: { user: this.settings.listenbrainzUser },
      librefm: { user: this.settings.librefmUser, waiting: this.waitingLibre },
      includeSpotify: this.settings.includeSpotify,
      queued: this.queue.length,
      lastError: this.settings.lastError,
      lastSent: this.settings.lastSent,
    };
  }

  private active(): ScrobbleService[] {
    return [
      ...(this.settings.lastfmUser ? ['lastfm' as const] : []),
      ...(this.settings.listenbrainzUser ? ['listenbrainz' as const] : []),
      ...(this.settings.librefmUser ? ['librefm' as const] : []),
    ];
  }

  /** A counted play: queued for every signed-in service, then sent. */
  async add(t: { title: string; artist: string; album?: string | null; albumArtist?: string | null; durationSec?: number | null; providerId?: string }, startedAt: number) {
    await this.loaded;
    if (t.providerId === 'spotify' && !this.settings.includeSpotify) return;
    // A Mixcloud mix is a whole DJ set, not one song: it counts in Your stats but isn't scrobbled.
    if (t.providerId === 'mixcloud') return;
    const s = makeScrobble(t, startedAt, this.active(), t.providerId === 'youtube');
    if (!s) return;
    this.queue.push(s);
    this.queue = cleanScrobbleQueue(this.queue);
    await this.saveQueue();
    this.changed();
    void this.flush();
  }

  private async senders(): Promise<ScrobbleSenders> {
    const out: ScrobbleSenders = {};
    if (this.settings.lastfmUser) {
      const [key, secret, sk] = await Promise.all([LASTFM_KEY_SECRET, LASTFM_SECRET_SECRET, LASTFM_SESSION_SECRET].map((k) => this.deps.secrets.get(k).catch(() => null)));
      if (key && secret && sk) { const c = this.lastfm(key, secret); out.lastfm = (p) => c.scrobble(sk, p); }
    }
    if (this.settings.listenbrainzUser) {
      const token = await this.deps.secrets.get(LISTENBRAINZ_TOKEN_SECRET).catch(() => null);
      if (token) { const c = this.listenbrainz(token); out.listenbrainz = (p) => c.submit(p); }
    }
    if (this.settings.librefmUser) {
      const sk = await this.deps.secrets.get(LIBREFM_SESSION_SECRET).catch(() => null);
      if (sk) { const c = this.librefm(); out.librefm = (p) => c.scrobble(sk, p); }
    }
    return out;
  }

  /** Sends what's waiting. One send at a time; a call while one runs waits for it. */
  flush(): Promise<void> {
    if (this.flushing) return this.flushing;
    this.flushing = (async () => {
      await this.loaded;
      if (!this.queue.length) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const before = this.queue;
      const r = await flushScrobbles(before, await this.senders(), Math.floor(this.now() / 1000));
      // Plays added while sending stay queued.
      const known = new Set(before.map((s) => s.id));
      this.queue = [...r.queue, ...this.queue.filter((s) => !known.has(s.id))];
      if (Object.values(r.sent).some((n) => n)) this.settings.lastSent = new Date(this.now()).toISOString();
      this.settings.lastError = r.error;
      for (const svc of r.signedOut) {
        if (svc === 'lastfm') { this.settings.lastfmUser = null; await this.deps.secrets.remove(LASTFM_SESSION_SECRET); }
        else if (svc === 'librefm') { this.settings.librefmUser = null; await this.deps.secrets.remove(LIBREFM_SESSION_SECRET); }
        else { this.settings.listenbrainzUser = null; await this.deps.secrets.remove(LISTENBRAINZ_TOKEN_SECRET); }
        this.deps.log?.(`${SERVICE_NAME[svc]} sign-in stopped working, signed out: ${r.error}`);
      }
      if (r.error && !r.signedOut.length) this.deps.log?.(`Couldn't send plays: ${r.error}`);
      await this.saveQueue();
      await this.saveSettings();
      this.changed();
    })().finally(() => { this.flushing = null; });
    return this.flushing;
  }

  private lastfm(apiKey: string, secret: string) { return new LastfmClient({ apiKey, secret, base: this.deps.lastfmBase }, this.deps.fetch); }
  private listenbrainz(token: string) { return new ListenBrainzClient({ token, base: this.deps.listenbrainzBase }, this.deps.fetch); }
  private librefm() { return librefmClient(this.deps.fetch, this.deps.librefmBase); }

  /** Step 1: checks the key and secret by asking Last.fm for a token, then gives the page where the user allows it. */
  async startLastfm(apiKey: string, secret: string): Promise<{ ok: boolean; message: string; url?: string }> {
    await this.loaded;
    const key = apiKey.trim(), sec = secret.trim();
    if (!/^[0-9a-f]{32}$/i.test(key)) return { ok: false, message: 'The API key should be 32 letters and numbers (0–9, a–f). Copy it again from your Last.fm API account page.' };
    if (!/^[0-9a-f]{32}$/i.test(sec)) return { ok: false, message: 'The shared secret should be 32 letters and numbers (0–9, a–f). Copy it again from your Last.fm API account page.' };
    if (key.toLowerCase() === sec.toLowerCase()) return { ok: false, message: 'The API key and shared secret are the same. Paste the shared secret (the second value) in its own box.' };
    const c = this.lastfm(key, sec);
    let token: string;
    try { token = await c.getToken(); } catch (e) {
      const err = e as ScrobbleError;
      return { ok: false, message: err.kind === 'auth' ? 'Last.fm didn\'t accept this API key and shared secret. Check both were copied completely.' : err.message };
    }
    await this.deps.secrets.set(LASTFM_KEY_SECRET, key);
    await this.deps.secrets.set(LASTFM_SECRET_SECRET, sec);
    await this.deps.secrets.set(LASTFM_TOKEN_SECRET, token);
    this.lastfmConfigured = true;
    this.waiting = true;
    this.changed();
    return { ok: true, message: 'Allow Tunebridge on the Last.fm page, then come back here.', url: c.authUrl(token) };
  }

  /** Step 2, after the user allowed it in the browser. quiet: checking on return to the app, no message if not yet. */
  async finishLastfm(quiet = false): Promise<{ ok: boolean; message: string }> {
    await this.loaded;
    const [key, sec, token] = await Promise.all([LASTFM_KEY_SECRET, LASTFM_SECRET_SECRET, LASTFM_TOKEN_SECRET].map((k) => this.deps.secrets.get(k).catch(() => null)));
    if (!key || !sec || !token) { this.waiting = false; this.changed(); return { ok: false, message: 'Start again with “Sign in with Last.fm”.' }; }
    try {
      const s = await this.lastfm(key, sec).getSession(token);
      await this.deps.secrets.set(LASTFM_SESSION_SECRET, s.key);
      await this.deps.secrets.remove(LASTFM_TOKEN_SECRET);
      this.settings.lastfmUser = s.name || 'Last.fm';
      this.settings.lastError = null;
      this.waiting = false;
      await this.saveSettings();
      this.changed();
      return { ok: true, message: `Signed in to Last.fm as ${this.settings.lastfmUser}` };
    } catch (e) {
      const msg = (e as Error).message;
      const code = (e as ScrobbleError).code;
      if (code === 14) {
        return { ok: false, message: quiet ? '' : 'Last.fm says Tunebridge isn\'t allowed yet. Tap “Yes, allow access” on the Last.fm page first.' };
      }
      if (code === 15 || code === 4) {
        await this.deps.secrets.remove(LASTFM_TOKEN_SECRET);
        this.waiting = false;
        this.changed();
        return { ok: false, message: 'That sign-in took too long and expired. Tap “Sign in with Last.fm” again.' };
      }
      return { ok: false, message: quiet ? '' : msg };
    }
  }

  async cancelLastfm() {
    await this.deps.secrets.remove(LASTFM_TOKEN_SECRET);
    this.waiting = false;
    this.changed();
  }

  /** Signs out and forgets the key and secret; plays still waiting for Last.fm are dropped. */
  async signOutLastfm() {
    await this.loaded;
    for (const k of [LASTFM_SESSION_SECRET, LASTFM_TOKEN_SECRET, LASTFM_KEY_SECRET, LASTFM_SECRET_SECRET]) await this.deps.secrets.remove(k);
    this.settings.lastfmUser = null;
    this.lastfmConfigured = false;
    this.waiting = false;
    this.dropPending('lastfm');
    await Promise.all([this.saveSettings(), this.saveQueue()]);
    this.changed();
  }

  /** Libre.fm step 1: asks for a token (no key of the user's own needed) and gives the page where they allow it. */
  async startLibrefm(): Promise<{ ok: boolean; message: string; url?: string }> {
    await this.loaded;
    const c = this.librefm();
    let token: string;
    try { token = await c.getToken(); } catch (e) {
      return { ok: false, message: `Couldn't start signing in to Libre.fm: ${(e as Error).message}` };
    }
    await this.deps.secrets.set(LIBREFM_TOKEN_SECRET, token);
    this.waitingLibre = true;
    this.changed();
    return { ok: true, message: 'Allow Tunebridge on the Libre.fm page, then come back here.', url: c.authUrl(token) };
  }

  /** Libre.fm step 2, after the user allowed it in the browser. quiet: checking on return to the app. */
  async finishLibrefm(quiet = false): Promise<{ ok: boolean; message: string }> {
    await this.loaded;
    const token = await this.deps.secrets.get(LIBREFM_TOKEN_SECRET).catch(() => null);
    if (!token) { this.waitingLibre = false; this.changed(); return { ok: false, message: 'Start again with “Sign in with Libre.fm”.' }; }
    try {
      const s = await this.librefm().getSession(token);
      await this.deps.secrets.set(LIBREFM_SESSION_SECRET, s.key);
      await this.deps.secrets.remove(LIBREFM_TOKEN_SECRET);
      this.settings.librefmUser = s.name || 'Libre.fm';
      this.settings.lastError = null;
      this.waitingLibre = false;
      await this.saveSettings();
      this.changed();
      return { ok: true, message: `Signed in to Libre.fm as ${this.settings.librefmUser}` };
    } catch (e) {
      const code = (e as ScrobbleError).code;
      if (code === 14) return { ok: false, message: quiet ? '' : 'Libre.fm says Tunebridge isn\'t allowed yet. Allow it on the Libre.fm page first.' };
      if (code === 15 || code === 4) {
        await this.deps.secrets.remove(LIBREFM_TOKEN_SECRET);
        this.waitingLibre = false;
        this.changed();
        return { ok: false, message: 'That sign-in expired. Tap “Sign in with Libre.fm” again.' };
      }
      return { ok: false, message: quiet ? '' : (e as Error).message };
    }
  }

  async cancelLibrefm() {
    await this.deps.secrets.remove(LIBREFM_TOKEN_SECRET);
    this.waitingLibre = false;
    this.changed();
  }

  async signOutLibrefm() {
    await this.loaded;
    for (const k of [LIBREFM_SESSION_SECRET, LIBREFM_TOKEN_SECRET]) await this.deps.secrets.remove(k);
    this.settings.librefmUser = null;
    this.waitingLibre = false;
    this.dropPending('librefm');
    await Promise.all([this.saveSettings(), this.saveQueue()]);
    this.changed();
  }

  async saveListenBrainz(token: string): Promise<{ ok: boolean; message: string }> {
    await this.loaded;
    const t = token.trim();
    if (!/^[0-9a-f-]{20,}$/i.test(t)) return { ok: false, message: 'Paste the user token from your ListenBrainz settings page (letters, numbers and dashes, no spaces).' };
    try {
      const user = await this.listenbrainz(t).validate();
      await this.deps.secrets.set(LISTENBRAINZ_TOKEN_SECRET, t);
      this.settings.listenbrainzUser = user || 'ListenBrainz';
      this.settings.lastError = null;
      await this.saveSettings();
      this.changed();
      return { ok: true, message: `Signed in to ListenBrainz as ${this.settings.listenbrainzUser}` };
    } catch (e) {
      return { ok: false, message: (e as ScrobbleError).kind === 'auth' ? 'ListenBrainz didn\'t accept this token. Copy it again from your ListenBrainz settings page.' : (e as Error).message };
    }
  }

  async signOutListenBrainz() {
    await this.loaded;
    await this.deps.secrets.remove(LISTENBRAINZ_TOKEN_SECRET);
    this.settings.listenbrainzUser = null;
    this.dropPending('listenbrainz');
    await Promise.all([this.saveSettings(), this.saveQueue()]);
    this.changed();
  }

  async setIncludeSpotify(on: boolean) {
    await this.loaded;
    this.settings.includeSpotify = on;
    await this.saveSettings();
    this.changed();
  }

  private dropPending(svc: ScrobbleService) {
    this.queue = this.queue.map((s) => ({ ...s, pending: s.pending.filter((p) => p !== svc) })).filter((s) => s.pending.length);
  }
}

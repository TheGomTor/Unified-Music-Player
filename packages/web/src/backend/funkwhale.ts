import {
  FunkwhaleClient, FunkwhaleError, cleanFunkwhaleUrl, funkwhaleAuthorizeUrl, funkwhaleRegisterApp, funkwhaleServerInfo,
  funkwhaleToken, FUNKWHALE_REDIRECT_URI,
} from '@ump/core';
import { logError } from '../log/errorLog';
import type { SecretStore } from './device';
import type { KeyValueStore } from './kv';
import type { FunkwhaleNative } from './native';

/** What Settings shows. */
export interface FunkwhaleStatus {
  url: string | null;
  serverName: string | null;
  user: string | null;
  signedIn: boolean;
  /** Waiting for the browser to come back. */
  pending: boolean;
  error: string | null;
}

export interface FunkwhaleDeps {
  kv: KeyValueStore;
  secrets: SecretStore;
  native: FunkwhaleNative | null;
  fetch?: typeof fetch;
  crypto?: Crypto;
  now?: () => number;
  /** Signed in: start a sync. */
  onSignedIn?: () => void;
  /** Signed out: drop its songs. */
  onSignOut?: () => Promise<void> | void;
  /** Tests: open the sign-in page here instead of the browser. */
  openUrl?: (url: string) => void;
}

interface Saved { url: string; serverName: string; user: string | null; clientId: string }
interface Pending { url: string; serverName: string; clientId: string; verifier: string; state: string }

const K = { settings: 'settings.funkwhale.v1', pending: 'funkwhale.pending.v1' };
/** Keystore keys: the app's secret on the server, the sign-in, and the listen token for audio addresses. */
export const FUNKWHALE_SECRETS = { clientSecret: 'funkwhale.clientSecret', refresh: 'funkwhale.refreshToken', listen: 'funkwhale.listenToken' };

const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/**
 * Funkwhale: sign-in through the server's own page in the browser (OAuth with PKCE; Tunebridge registers itself
 * on the server the first time), then the user's songs are read into the library by the device backend.
 * Only the refresh token, the app's secret and the listen token are kept, in the Keystore.
 */
export class FunkwhaleService {
  private saved: Saved | null = null;
  private signedIn = false;
  private listen: string | null = null;
  private access: { token: string; expiresAt: number } | null = null;
  private pending = false;
  private error: string | null = null;
  private listeners = new Set<() => void>();
  readonly loaded: Promise<void>;

  constructor(private deps: FunkwhaleDeps) {
    this.loaded = (async () => {
      this.saved = (await deps.kv.get<Saved>(K.settings)) ?? null;
      this.pending = Boolean(await deps.kv.get<Pending>(K.pending));
      if (this.saved) {
        this.signedIn = Boolean(await deps.secrets.get(FUNKWHALE_SECRETS.refresh));
        this.listen = await deps.secrets.get(FUNKWHALE_SECRETS.listen);
      }
    })();
    void deps.native?.addListener('authRedirect', ({ url }) => { void this.completeSignIn(url); });
  }

  private now() { return this.deps.now?.() ?? Date.now(); }
  private get fetchImpl() { return this.deps.fetch ?? ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a)); }

  subscribe(fn: () => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private emit() { for (const fn of this.listeners) fn(); }

  async status(): Promise<FunkwhaleStatus> {
    await this.loaded;
    return {
      url: this.saved?.url ?? null, serverName: this.saved?.serverName ?? null, user: this.saved?.user ?? null,
      signedIn: this.signedIn, pending: this.pending, error: this.error,
    };
  }

  /** Signed in, so the device backend syncs it. */
  async active(): Promise<boolean> { await this.loaded; return Boolean(this.saved && this.signedIn); }
  /** Set up (even if signed out), so it's listed with a "sign in again" status. */
  async configured(): Promise<boolean> { await this.loaded; return Boolean(this.saved); }
  get serverUrl(): string | null { return this.saved?.url ?? null; }
  get serverName(): string | null { return this.saved?.serverName ?? null; }
  /** The token Funkwhale gives audio players (sent as token= in listen addresses). */
  get listenToken(): string | null { return this.listen; }

  /** Checks the address, registers the app if needed, and opens the server's sign-in page. */
  async signIn(address: string): Promise<{ ok: boolean; message: string }> {
    await this.loaded;
    const url = cleanFunkwhaleUrl(address);
    if (!url) return { ok: false, message: 'Enter your Funkwhale server\'s address, e.g. https://open.audio' };
    try {
      const info = await funkwhaleServerInfo(url, this.fetchImpl);
      let clientId = this.saved?.url === url ? this.saved.clientId : null;
      let secret = clientId ? await this.deps.secrets.get(FUNKWHALE_SECRETS.clientSecret) : null;
      if (!clientId || secret === null) {
        const app = await funkwhaleRegisterApp(url, this.fetchImpl);
        clientId = app.clientId; secret = app.clientSecret;
        await this.deps.secrets.set(FUNKWHALE_SECRETS.clientSecret, secret);
      }
      const cr = this.deps.crypto ?? globalThis.crypto;
      const verifier = b64url(cr.getRandomValues(new Uint8Array(48)));
      const state = b64url(cr.getRandomValues(new Uint8Array(16)));
      const challenge = b64url(new Uint8Array(await cr.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
      await this.deps.kv.set(K.pending, { url, serverName: info.name, clientId, verifier, state } satisfies Pending);
      this.pending = true;
      this.error = null;
      this.emit();
      const page = funkwhaleAuthorizeUrl({ url, clientId, state, challenge });
      if (this.deps.openUrl) this.deps.openUrl(page);
      else if (this.deps.native) await this.deps.native.openAuth({ url: page });
      else throw new FunkwhaleError('Signing in to Funkwhale works in the Android app');
      return { ok: true, message: `Sign in on ${info.name}'s page in your browser, then come back here.` };
    } catch (e) {
      this.pending = false;
      await this.deps.kv.delete(K.pending);
      this.emit();
      return { ok: false, message: (e as Error).message };
    }
  }

  /** The server sent the browser back to unifiedplayer://funkwhale-callback?code=…&state=…. */
  async completeSignIn(redirect: string): Promise<void> {
    await this.loaded;
    const p = await this.deps.kv.get<Pending>(K.pending);
    await this.deps.kv.delete(K.pending);
    this.pending = false;
    try {
      const u = new URL(redirect);
      const err = u.searchParams.get('error');
      if (err) throw new Error(err === 'access_denied' ? 'Funkwhale sign-in was cancelled' : `Funkwhale sign-in failed: ${err}`);
      const code = u.searchParams.get('code');
      if (!p || !code || u.searchParams.get('state') !== p.state) throw new Error('Funkwhale sign-in didn\'t match. Try again.');
      const secret = (await this.deps.secrets.get(FUNKWHALE_SECRETS.clientSecret)) ?? '';
      const t = await funkwhaleToken(p.url, {
        grant_type: 'authorization_code', code, redirect_uri: FUNKWHALE_REDIRECT_URI, client_id: p.clientId, client_secret: secret, code_verifier: p.verifier,
      }, this.now(), this.fetchImpl);
      this.access = { token: t.accessToken, expiresAt: t.expiresAt };
      if (t.refreshToken) await this.deps.secrets.set(FUNKWHALE_SECRETS.refresh, t.refreshToken);
      this.saved = { url: p.url, serverName: p.serverName, user: null, clientId: p.clientId };
      this.signedIn = true;
      const me = await this.client().me();
      this.saved.user = me.username || null;
      if (me.listenToken) { this.listen = me.listenToken; await this.deps.secrets.set(FUNKWHALE_SECRETS.listen, me.listenToken); }
      await this.deps.kv.set(K.settings, this.saved);
      this.error = null;
      this.emit();
      this.deps.onSignedIn?.();
    } catch (e) {
      logError('funkwhale', `Sign-in failed: ${(e as Error).message}`);
      this.error = (e as Error).message;
      this.emit();
    }
  }

  /** A current access token, renewed with the refresh token when it has (nearly) run out. */
  private async token(): Promise<string> {
    await this.loaded;
    if (this.access && this.access.expiresAt - 60_000 > this.now()) return this.access.token;
    const refresh = await this.deps.secrets.get(FUNKWHALE_SECRETS.refresh);
    if (!this.saved || !refresh) throw new FunkwhaleError('Funkwhale signed out — sign in again in Settings', 401);
    try {
      const secret = (await this.deps.secrets.get(FUNKWHALE_SECRETS.clientSecret)) ?? '';
      const t = await funkwhaleToken(this.saved.url, { grant_type: 'refresh_token', refresh_token: refresh, client_id: this.saved.clientId, client_secret: secret }, this.now(), this.fetchImpl);
      this.access = { token: t.accessToken, expiresAt: t.expiresAt };
      if (t.refreshToken && t.refreshToken !== refresh) await this.deps.secrets.set(FUNKWHALE_SECRETS.refresh, t.refreshToken);
      return t.accessToken;
    } catch (e) {
      if (e instanceof FunkwhaleError && e.statusCode === 401) {
        // The sign-in ended on the server: keep the songs, ask to sign in again.
        await this.deps.secrets.remove(FUNKWHALE_SECRETS.refresh);
        this.signedIn = false;
        this.access = null;
        this.emit();
      }
      throw e;
    }
  }

  client(): FunkwhaleClient {
    if (!this.saved) throw new FunkwhaleError('Funkwhale isn\'t set up');
    return new FunkwhaleClient(this.saved.url, () => this.token(), this.fetchImpl);
  }

  /** Before a sync: the listen token can change (the user may renew it on the server). */
  async refreshListenToken(): Promise<void> {
    const me = await this.client().me();
    if (me.listenToken && me.listenToken !== this.listen) {
      this.listen = me.listenToken;
      await this.deps.secrets.set(FUNKWHALE_SECRETS.listen, me.listenToken);
    }
  }

  async signOut(): Promise<void> {
    await this.loaded;
    for (const k of Object.values(FUNKWHALE_SECRETS)) await this.deps.secrets.remove(k);
    await this.deps.kv.delete(K.settings);
    await this.deps.kv.delete(K.pending);
    this.saved = null;
    this.signedIn = false;
    this.listen = null;
    this.access = null;
    this.pending = false;
    this.error = null;
    this.emit();
    await this.deps.onSignOut?.();
  }
}

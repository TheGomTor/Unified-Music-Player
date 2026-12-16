import {
  SpotifyClient, SpotifyError, spotifyAuthorizeUrl, checkSpotifyClientId, isSpotifyNotAdded, SPOTIFY_NOT_ADDED_MESSAGE, spotifyTokenRequest, SPOTIFY_REDIRECT_URI, SPOTIFY_REAUTH_MESSAGE, missingSpotifyScopes, SPOTIFY_SCOPES, SPOTIFY_PLAYBACK_SCOPES, hasSpotifyPlaybackScopes,
  type SpotifyAlbum, type SpotifySong, type Track,
} from '@ump/core';
import type { SpotifySource, SpotifyStatus, SpotifyResults } from './types';
import { EMPTY_IMPORT, PlaylistImport, type ImportState, type ImportWriter } from './playlistImport';
import type { SecretStore } from './device';
import type { KeyValueStore } from './kv';
import type { SpotifyNative } from './native';
import { logError } from '../log/errorLog';

export const SPOTIFY_REFRESH_SECRET = 'spotify.refreshToken';
const K = { settings: 'settings.spotify.v1', sync: 'spotify.sync.v1' };
const PKCE_KEY = 'ump.spotify.pkce.v1';
const CACHE_SIZE = 30;

/** What the sync remembers (kv `spotify.sync.v1`; older versions also kept a playlist snapshot, now unused). */
type SyncState = ImportState;
const EMPTY_SYNC: SyncState = EMPTY_IMPORT;

export interface SpotifyDeps {
  kv: KeyValueStore;
  secrets: SecretStore;
  native: SpotifyNative | null;
  fetch?: typeof fetch;
  now?: () => number;
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  crypto?: Crypto;
}

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/**
 * Spotify for the on-device backend. Sign-in is Authorization Code with PKCE (no client secret) in
 * the browser; the refresh token lives in the Android Keystore (SecretStore), the access token only
 * in memory. Search and the user's library use the Web API; songs play in the Spotify app.
 */
export class SpotifyService implements SpotifySource {
  readonly client: SpotifyClient;
  private clientId: string | null = null;
  private access: { token: string; expiresAt: number } | null = null;
  private refreshing: Promise<string | null> | null = null;
  private signedIn = false;
  private user: { name: string; premium: boolean | null } | null = null;
  private syncState: SyncState = EMPTY_SYNC;
  private importer: PlaylistImport;
  private cache = new Map<string, unknown>();
  /** Covers of songs seen in search results (they aren't in the library yet). */
  private art = new Map<string, string>();
  private subs = new Set<() => void>();
  private loaded: Promise<void>;
  private writer: ImportWriter | null = null;
  private signInError: string | null = null;

  constructor(private deps: SpotifyDeps) {
    this.client = new SpotifyClient({ token: () => this.token(), onError: (e) => this.checkReauth(e) }, deps.fetch);
    this.loaded = (async () => {
      const [settings, sync, refresh] = await Promise.all([
        deps.kv.get<{ clientId: string }>(K.settings).catch(() => null),
        deps.kv.get<SyncState>(K.sync).catch(() => null),
        deps.secrets.get(SPOTIFY_REFRESH_SECRET).catch(() => null),
      ]);
      this.clientId = settings?.clientId ?? null;
      this.syncState = { ...EMPTY_SYNC, ...(sync ?? {}) };
      this.signedIn = Boolean(refresh && this.clientId);
    })();
    this.importer = new PlaylistImport('spotify', {
      likedName: 'Liked Songs',
      likedCount: () => this.client.likedCount(),
      liked: async (p) => this.remember(await this.client.likedSongs((n, total) => p(n, total))),
      playlists: async () => (await this.client.playlists()).map((pl) => ({ id: pl.id, name: pl.name, count: pl.trackCount })),
      playlistTracks: async (id) => this.remember(await this.client.playlistSongs(id)),
    }, () => this.writer, {
      get: () => this.syncState,
      set: async (st) => { this.syncState = st; await this.deps.kv.set(K.sync, st); },
    }, () => this.emit(), () => this.now());
    void deps.native?.addListener('authRedirect', ({ url }) => { void this.completeSignIn(url); });
  }

  /** DeviceBackend hands over its library so imports can write to it. */
  attach(writer: ImportWriter) {
    this.writer = writer;
    // Playlists imported by older versions get their Spotify mark.
    void this.loaded.then(() => this.importer.markExisting()).catch(() => {});
  }

  private now() { return this.deps.now ? this.deps.now() : Date.now(); }
  private storage() { return this.deps.storage ?? globalThis.localStorage; }
  private emit() { for (const cb of this.subs) cb(); }
  subscribe(cb: () => void) { this.subs.add(cb); return () => { this.subs.delete(cb); }; }

  async getClientId() { await this.loaded; return this.clientId; }

  async status(): Promise<SpotifyStatus> {
    await this.loaded;
    const installed = this.deps.native ? await this.deps.native.isInstalled().then((r) => r.installed, () => null) : null;
    if (this.signedIn && !this.user) {
      try { const me = await this.client.me(); this.user = { name: me.name, premium: me.product ? me.product === 'premium' : null }; } catch (e) {
        // An account missing from the app's User Management: say so in the card instead of failing later.
        if ((e as Error).message === SPOTIFY_NOT_ADDED_MESSAGE && this.signInError !== SPOTIFY_NOT_ADDED_MESSAGE) {
          this.signInError = SPOTIFY_NOT_ADDED_MESSAGE;
          logError('spotify', 'Signed in, but the account is not in the app\'s User Management');
        }
      }
    }
    return {
      clientId: this.clientId,
      signedIn: this.signedIn,
      user: this.user?.name ?? null,
      premium: this.user?.premium ?? null,
      appInstalled: installed,
      sync: (() => { const p = this.importer.progress(); return { ...p, error: p.error ?? this.signInError }; })(),
    };
  }

  async setClientId(id: string) {
    await this.loaded;
    const check = checkSpotifyClientId(id);
    if (!check.ok) return { ok: false, message: check.problem ?? 'Paste the Client ID from your app in the Spotify dashboard.' };
    const clean = check.clean;
    if (clean !== this.clientId) await this.forget();
    this.clientId = clean;
    await this.deps.kv.set(K.settings, { clientId: clean });
    this.emit();
    return { ok: true, message: 'Client ID saved. Now sign in to Spotify.' };
  }

  async signIn() {
    await this.loaded;
    if (!this.clientId) throw new Error('Add your Spotify client ID first');
    const cr = this.deps.crypto ?? globalThis.crypto;
    const verifier = b64url(cr.getRandomValues(new Uint8Array(48)));
    const state = b64url(cr.getRandomValues(new Uint8Array(16)));
    const challenge = b64url(new Uint8Array(await cr.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
    this.storage().setItem(PKCE_KEY, JSON.stringify({ verifier, state }));
    this.signInError = null;
    const url = spotifyAuthorizeUrl({ clientId: this.clientId, redirectUri: SPOTIFY_REDIRECT_URI, challenge, state, scopes: [...SPOTIFY_SCOPES, ...SPOTIFY_PLAYBACK_SCOPES] });
    if (this.deps.native) await this.deps.native.openAuth({ url });
    else throw new Error('Signing in to Spotify works in the Android app');
  }

  /** Spotify redirected back to unifiedplayer://spotify-callback?code=…&state=…. */
  async completeSignIn(url: string) {
    await this.loaded;
    const u = new URL(url);
    const saved = JSON.parse(this.storage().getItem(PKCE_KEY) ?? 'null') as { verifier: string; state: string } | null;
    this.storage().removeItem(PKCE_KEY);
    const err = u.searchParams.get('error');
    const code = u.searchParams.get('code');
    try {
      if (err) throw new Error(err === 'access_denied' ? 'Spotify sign-in was cancelled' : `Spotify sign-in failed: ${err}`);
      if (!code || !saved || saved.state !== u.searchParams.get('state') || !this.clientId) throw new Error('Spotify sign-in didn\'t match. Try again.');
      const t = await spotifyTokenRequest({ grant_type: 'authorization_code', code, redirect_uri: SPOTIFY_REDIRECT_URI, client_id: this.clientId, code_verifier: saved.verifier }, this.now(), this.deps.fetch);
      const missing = missingSpotifyScopes(t.scope);
      if (missing.length) throw new Error(`Spotify didn't grant: ${missing.join(', ')}. Sign in again and allow everything.`);
      this.access = { token: t.accessToken, expiresAt: t.expiresAt };
      this.grantedScope = t.scope ?? null;
      if (t.refreshToken) await this.deps.secrets.set(SPOTIFY_REFRESH_SECRET, t.refreshToken);
      this.signedIn = true;
      this.user = null;
      this.signInError = null;
      this.emit();
    } catch (e) {
      logError('spotify', `Sign-in failed: ${(e as Error).message}`);
      this.signInError = isSpotifyNotAdded((e as Error).message) ? SPOTIFY_NOT_ADDED_MESSAGE : (e as Error).message;
      this.emit();
    }
  }

  /** Permissions Spotify granted to the current sign-in (from the last token answer). */
  private grantedScope: string | null = null;

  /**
   * For playing inside Tunebridge (Web Playback SDK): a current access token and whether the sign-in includes the
   * playback permissions (sign-ins from before this version don't: the user signs in again).
   */
  async playbackToken(): Promise<{ token: string | null; playbackScopes: boolean }> {
    const token = await this.token();
    return { token, playbackScopes: hasSpotifyPlaybackScopes(this.grantedScope) };
  }

  /** A valid access token, refreshed when it's (nearly) expired. */
  private async token(): Promise<string | null> {
    await this.loaded;
    if (this.access && this.access.expiresAt - 60_000 > this.now()) return this.access.token;
    if (!this.signedIn || !this.clientId) return null;
    this.refreshing ??= (async () => {
      const refresh = await this.deps.secrets.get(SPOTIFY_REFRESH_SECRET);
      if (!refresh) { this.signedIn = false; return null; }
      try {
        const t = await spotifyTokenRequest({ grant_type: 'refresh_token', refresh_token: refresh, client_id: this.clientId! }, this.now(), this.deps.fetch);
        if (missingSpotifyScopes(t.scope).length) {
          await this.needReauth();
          throw new SpotifyError(SPOTIFY_REAUTH_MESSAGE, 401, true);
        }
        this.access = { token: t.accessToken, expiresAt: t.expiresAt };
        this.grantedScope = t.scope ?? null;
        if (t.refreshToken && t.refreshToken !== refresh) await this.deps.secrets.set(SPOTIFY_REFRESH_SECRET, t.refreshToken);
        return t.accessToken;
      } catch (e) {
        logError('spotify', `Couldn't renew the sign-in: ${(e as Error).message}`);
        if (e instanceof SpotifyError && e.status >= 400 && e.status < 500) { await this.forget(); this.emit(); }
        throw e;
      }
    })().finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  private async needReauth() {
    await this.forget();
    this.signInError = SPOTIFY_REAUTH_MESSAGE;
    this.emit();
  }

  private async checkReauth(e: unknown) {
    if (e instanceof SpotifyError && e.needsSignIn && this.signedIn) await this.needReauth();
  }

  /** Sign out: drop tokens (the client ID and imported songs stay). */
  private async forget() {
    this.access = null;
    this.signedIn = false;
    this.user = null;
    this.cache.clear();
    await this.deps.secrets.remove(SPOTIFY_REFRESH_SECRET).catch(() => {});
    await this.deps.native?.disconnect().catch(() => {});
  }

  async signOut() { await this.loaded; await this.forget(); this.emit(); }

  async connectApp() {
    await this.loaded;
    if (!this.deps.native) return { ok: false, message: 'Spotify playback works in the Android app' };
    if (!this.clientId) return { ok: false, message: 'Add your Spotify client ID first' };
    try {
      await this.deps.native.connect({ clientId: this.clientId });
      return { ok: true, message: 'Connected to the Spotify app' };
    } catch (e) { return { ok: false, message: (e as Error).message }; }
  }

  async openStore() { await this.deps.native?.openStore(); }

  // ---------- search ----------

  private remember(songs: SpotifySong[]): Track[] {
    // The cover also rides on the song itself, so a queue restored after a restart still shows it.
    for (const s of songs) if (s.artworkUrl) { this.art.set(s.track.id, s.artworkUrl); s.track.artworkUrl ??= s.artworkUrl; }
    while (this.art.size > 2000) this.art.delete(this.art.keys().next().value!);
    return songs.map((s) => s.track);
  }

  /** Cover for a Spotify song seen in results (library songs keep theirs in the catalog). */
  artworkFor(trackId: string): string | null { return this.art.get(trackId) ?? null; }

  async searchSongs(query: string, offset = 0): Promise<SpotifyResults<Track>> {
    const page = await this.cached('songs', query, offset, (q) => this.client.searchSongs(q, offset));
    return { items: this.remember(page.items), next: page.next };
  }

  async searchAlbums(query: string, offset = 0): Promise<SpotifyResults<SpotifyAlbum>> {
    const page = await this.cached('albums', query, offset, (q) => this.client.searchAlbums(q, offset));
    return { items: page.items, next: page.next };
  }

  async albumTracks(album: SpotifyAlbum): Promise<Track[]> {
    const songs = await this.cached('album', album.id, 0, () => this.client.albumSongs(album.id));
    return this.remember(songs);
  }

  private async cached<T>(kind: string, query: string, offset: number, run: (q: string) => Promise<T>): Promise<T> {
    const q = query.trim().replace(/\s+/g, ' ');
    const ck = `${kind}\u0000${q.toLowerCase()}\u0000${offset}`;
    const hit = this.cache.get(ck) as T | undefined;
    if (hit) { this.cache.delete(ck); this.cache.set(ck, hit); return hit; }
    const out = await run(q);
    this.cache.set(ck, out);
    while (this.cache.size > CACHE_SIZE) this.cache.delete(this.cache.keys().next().value!);
    return out;
  }

  // ---------- picked import ----------

  async importChoices() {
    await this.loaded;
    if (!this.signedIn) throw new Error('Sign in to Spotify first');
    return this.importer.choices();
  }

  async importSelected(ids: string[]) {
    await this.loaded;
    if (!this.signedIn) throw new Error('Sign in to Spotify first');
    return this.importer.importSelected(ids);
  }

  async updatePlaylist(appId: number, remoteId: string) {
    await this.loaded;
    if (!this.signedIn) throw new Error('Sign in to Spotify to update this playlist');
    await this.importer.updatePlaylist(appId, remoteId);
  }
}

import { TidalClient, TidalError, TIDAL_SCOPES, isTidalClientId, type TidalAlbum, type TidalSong, type Track } from '@ump/core';
import type { TidalSource, TidalStatus, TidalResults } from './types';
import type { KeyValueStore } from './kv';
import type { TidalNative } from './native';

const K = { settings: 'settings.tidal.v1', sync: 'tidal.sync.v1' };
const CACHE_SIZE = 30;

interface SyncState {
  at: string | null; songs: number;
  /** Favourites already turned into likes, so un-liking one here sticks. */
  importedLikes: string[];
}
const EMPTY_SYNC: SyncState = { at: null, songs: 0, importedLikes: [] };

/** What the import writes into the on-device library (implemented by DeviceBackend). */
export interface TidalLibraryWriter {
  saveSongs(songs: TidalSong[]): Promise<void>;
  like(trackIds: string[]): Promise<void>;
}

export interface TidalDeps {
  kv: KeyValueStore;
  native: TidalNative | null;
  /** Used only without the native plugin (tests, browser preview); the app calls the API through the plugin. */
  fetch?: typeof fetch;
  now?: () => number;
}

/**
 * TIDAL for the on-device backend. Sign-in, tokens and playback live in TIDAL's own SDK on the phone
 * (TidalPlugin.kt): the tokens are stored encrypted there and refreshed by it; this side only asks it
 * for a current access token. API calls go through the plugin as well (no CORS for the WebView).
 */
export class TidalService implements TidalSource {
  readonly client: TidalClient;
  private clientId: string | null = null;
  private signedIn = false;
  private restartNeeded = false;
  private userId: string | null = null;
  private syncState: SyncState = EMPTY_SYNC;
  private sync = { running: false, error: null as string | null, progress: null as string | null };
  private signInError: string | null = null;
  private cache = new Map<string, unknown>();
  /** Covers of songs seen in results (they aren't in the library yet). */
  private art = new Map<string, string>();
  private subs = new Set<() => void>();
  private loaded: Promise<void>;
  private writer: TidalLibraryWriter | null = null;

  constructor(private deps: TidalDeps) {
    this.client = new TidalClient({ token: () => this.token() }, deps.native ? this.nativeFetch(deps.native) : deps.fetch);
    this.loaded = (async () => {
      const [settings, sync] = await Promise.all([
        deps.kv.get<{ clientId: string }>(K.settings).catch(() => null),
        deps.kv.get<SyncState>(K.sync).catch(() => null),
      ]);
      this.clientId = settings?.clientId ?? null;
      this.syncState = { ...EMPTY_SYNC, ...(sync ?? {}) };
      if (this.clientId && deps.native) {
        try {
          const r = await deps.native.configure({ clientId: this.clientId, scopes: TIDAL_SCOPES });
          this.restartNeeded = r.restartNeeded;
          this.signedIn = (await deps.native.status()).signedIn;
        } catch { /* shown when used */ }
      }
    })();
    void deps.native?.addListener('authResult', (r) => { void this.onAuthResult(r); });
  }

  /** fetch() over the plugin's request(): the WebView can't call TIDAL's API directly (CORS). */
  private nativeFetch(native: TidalNative): typeof fetch {
    return (async (input: RequestInfo | URL) => {
      const r = await native.request({ url: String(input) });
      return new Response(r.body || null, { status: r.status });
    }) as typeof fetch;
  }

  attach(writer: TidalLibraryWriter) { this.writer = writer; }

  private now() { return this.deps.now ? this.deps.now() : Date.now(); }
  private emit() { for (const cb of this.subs) cb(); }
  subscribe(cb: () => void) { this.subs.add(cb); return () => { this.subs.delete(cb); }; }

  async status(): Promise<TidalStatus> {
    await this.loaded;
    return {
      clientId: this.clientId,
      signedIn: this.signedIn,
      restartNeeded: this.restartNeeded,
      sync: { running: this.sync.running, at: this.syncState.at, songs: this.syncState.songs, error: this.sync.error ?? this.signInError, progress: this.sync.progress },
    };
  }

  async setClientId(id: string) {
    await this.loaded;
    const clean = id.trim();
    if (!isTidalClientId(clean)) return { ok: false, message: 'A TIDAL client ID is letters and numbers with no spaces. Copy it from your app in the TIDAL developer dashboard.' };
    if (clean === this.clientId) return { ok: true, message: 'Client ID saved. Now sign in to TIDAL.' };
    const hadOne = this.clientId !== null;
    if (hadOne && this.signedIn) await this.signOut();
    this.clientId = clean;
    await this.deps.kv.set(K.settings, { clientId: clean });
    let message = 'Client ID saved. Now sign in to TIDAL.';
    if (this.deps.native) {
      try {
        const r = await this.deps.native.configure({ clientId: clean, scopes: TIDAL_SCOPES });
        this.restartNeeded = r.restartNeeded;
        if (r.restartNeeded) message = 'Client ID saved. Close Tunebridge and open it again, then sign in to TIDAL.';
      } catch (e) { message = (e as Error).message; }
    }
    this.emit();
    return { ok: true, message };
  }

  async signIn() {
    await this.loaded;
    if (!this.clientId) throw new Error('Add your TIDAL client ID first');
    if (!this.deps.native) throw new Error('Signing in to TIDAL works in the Android app');
    if (this.restartNeeded) throw new Error('Close Tunebridge and open it again to use the new client ID');
    this.signInError = null;
    this.emit();
    await this.deps.native.login();
  }

  private async onAuthResult(r: { ok: boolean; error: string | null }) {
    await this.loaded;
    if (r.ok) {
      this.signedIn = true;
      this.signInError = null;
      this.userId = null;
      this.cache.clear();
      this.emit();
      void this.syncLibrary().catch(() => {});
    } else {
      this.signInError = r.error ?? 'TIDAL sign-in failed';
      this.emit();
    }
  }

  private async token(): Promise<string | null> {
    await this.loaded;
    if (!this.signedIn || !this.deps.native) return null;
    const t = await this.deps.native.token();
    if (!t.token) {
      this.signedIn = false;
      this.emit();
      return null;
    }
    this.userId = t.userId;
    return t.token;
  }

  async signOut() {
    await this.loaded;
    await this.deps.native?.logout().catch(() => {});
    this.signedIn = false;
    this.userId = null;
    this.cache.clear();
    this.emit();
  }

  // ---------- search ----------

  private remember(songs: TidalSong[]): Track[] {
    // The cover also rides on the song itself, so a queue restored after a restart still shows it.
    for (const s of songs) if (s.artworkUrl) { this.art.set(s.track.id, s.artworkUrl); s.track.artworkUrl ??= s.artworkUrl; }
    while (this.art.size > 2000) this.art.delete(this.art.keys().next().value!);
    return songs.map((s) => s.track);
  }

  /** Cover for a TIDAL song seen in results (library songs keep theirs in the catalog). */
  artworkFor(trackId: string): string | null { return this.art.get(trackId) ?? null; }

  async searchSongs(query: string, cursor?: string | null): Promise<TidalResults<Track>> {
    const page = await this.cached('songs', query, cursor, (q) => this.client.searchSongs(q, cursor));
    return { items: this.remember(page.items), next: page.next };
  }

  async searchAlbums(query: string, cursor?: string | null): Promise<TidalResults<TidalAlbum>> {
    return this.cached('albums', query, cursor, (q) => this.client.searchAlbums(q, cursor));
  }

  async albumTracks(album: TidalAlbum): Promise<Track[]> {
    return this.remember(await this.cached('album', album.id, null, () => this.client.albumSongs(album.id)));
  }

  private async cached<T>(kind: string, query: string, cursor: string | null | undefined, run: (q: string) => Promise<T>): Promise<T> {
    const q = query.trim().replace(/\s+/g, ' ');
    const ck = `${kind}\u0000${q.toLowerCase()}\u0000${cursor ?? ''}`;
    const hit = this.cache.get(ck) as T | undefined;
    if (hit) { this.cache.delete(ck); this.cache.set(ck, hit); return hit; }
    const out = await run(q);
    this.cache.set(ck, out);
    while (this.cache.size > CACHE_SIZE) this.cache.delete(this.cache.keys().next().value!);
    return out;
  }

  // ---------- favourites import ----------

  async syncLibrary() {
    await this.loaded;
    const w = this.writer;
    if (!w || !this.signedIn || this.sync.running) return;
    this.sync = { running: true, error: null, progress: 'Favourites…' };
    this.emit();
    try {
      await this.token();
      const liked = await this.client.likedSongs((n) => { this.sync.progress = `Favourites ${n}`; this.emit(); });
      this.remember(liked);
      await w.saveSongs(liked);
      const st: SyncState = { ...this.syncState };
      const imported = new Set(st.importedLikes);
      const fresh = liked.map((s) => s.track.id).filter((id) => !imported.has(id));
      if (fresh.length) await w.like(fresh.reverse()); // oldest first, so the newest ends up on top
      st.importedLikes = [...new Set([...st.importedLikes, ...liked.map((s) => s.track.id)])];
      st.songs = liked.length;
      st.at = new Date(this.now()).toISOString();
      this.syncState = st;
      await this.deps.kv.set(K.sync, st);
      this.sync = { running: false, error: null, progress: null };
    } catch (e) {
      this.sync = { running: false, error: (e as Error).message, progress: null };
    }
    this.emit();
  }
}

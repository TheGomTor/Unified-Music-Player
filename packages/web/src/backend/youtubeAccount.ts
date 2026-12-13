import { YouTubeClient, youtubeToTrack } from '@ump/core';
import type { YouTubeAccountSource, YouTubeAccountStatus } from './types';
import type { KeyValueStore } from './kv';
import type { GoogleNative } from './native';
import { EMPTY_IMPORT, PlaylistImport, type ImportState, type ImportWriter } from './playlistImport';
import { logError, logWarn } from '../log/errorLog';

const K = 'youtube.account.v1';

interface State extends ImportState {
  signedIn: boolean;
  name: string | null;
}
const EMPTY: State = { ...EMPTY_IMPORT, signedIn: false, name: null };

export interface YouTubeAccountDeps {
  kv: KeyValueStore;
  native: GoogleNative | null;
  fetch?: typeof fetch;
  headers?: Record<string, string>;
  baseUrl?: string;
  now?: () => number;
}

/**
 * Sign in with Google for YouTube: the user picks which of their YouTube playlists (and their liked music) to import,
 * like the Spotify import. Nothing is imported automatically. Google Play services keeps the token; we ask it for a
 * current one on every request and store only whether the user signed in. Search keeps using the API key (YouTubeService).
 */
export class YouTubeAccountService implements YouTubeAccountSource {
  private state: State = EMPTY;
  private available = false;
  private subs = new Set<() => void>();
  private loaded: Promise<void>;
  private writer: ImportWriter | null = null;
  private readonly client: YouTubeClient;
  private readonly importer: PlaylistImport;

  constructor(private deps: YouTubeAccountDeps) {
    this.client = new YouTubeClient({ token: () => this.token(false), headers: deps.headers, baseUrl: deps.baseUrl }, deps.fetch);
    this.loaded = (async () => {
      const [st, av] = await Promise.all([
        deps.kv.get<State>(K).catch(() => null),
        deps.native ? deps.native.available().then((a) => a.available, () => false) : Promise.resolve(false),
      ]);
      this.state = { ...EMPTY, ...(st ?? {}) };
      this.available = av;
    })();
    this.importer = new PlaylistImport('youtube', {
      likedName: 'Liked music',
      likedCount: async () => null, // YouTube only says how many videos were liked, not how many are music
      liked: async (p) => (await this.client.likedMusic(1000, (n) => p(n, null))).map((v) => youtubeToTrack(v)),
      playlists: async () => (await this.client.myPlaylists()).map((pl) => ({ id: pl.id, name: pl.title, count: pl.count })),
      playlistTracks: async (id) => (await this.client.albumSongs(id, 500)).map((v) => youtubeToTrack(v)),
    }, () => this.writer, {
      get: () => this.state,
      // Signing out while importing wins.
      set: async (st) => { this.state = { ...this.state, ...st, signedIn: this.state.signedIn, name: this.state.name }; await this.deps.kv.set(K, this.state); },
    }, () => this.emit(), () => this.now());
  }

  attach(writer: ImportWriter) {
    this.writer = writer;
    void this.loaded.then(() => this.importer.markExisting()).catch(() => {});
  }

  subscribe(cb: () => void) { this.subs.add(cb); return () => { this.subs.delete(cb); }; }
  private emit() { for (const cb of this.subs) cb(); }
  private now() { return (this.deps.now ?? Date.now)(); }

  async status(): Promise<YouTubeAccountStatus> {
    await this.loaded;
    return { available: this.available, signedIn: this.state.signedIn, name: this.state.name, sync: this.importer.progress() };
  }

  private async token(interactive: boolean): Promise<string> {
    if (!this.deps.native) throw new Error('Sign in with Google works in the Android app');
    try {
      return (await this.deps.native.authorize({ interactive })).token;
    } catch (e) {
      const err = e as Error & { code?: string };
      (interactive ? logError : logWarn)('google', `Google sign-in: ${err.message}${err.code ? ` (${err.code})` : ''}`);
      if (!interactive && err.code === 'NEEDS_SIGN_IN' && this.state.signedIn) {
        // Access was removed in the Google account (or expired for good): show the user as signed out.
        this.state = { ...this.state, signedIn: false };
        await this.save();
      }
      throw new Error(err.message || 'Google sign-in failed');
    }
  }

  private async save() { await this.deps.kv.set(K, this.state); this.emit(); }

  async signIn() {
    await this.loaded;
    if (!this.deps.native) return { ok: false, message: 'Sign in with Google works in the Android app' };
    if (!this.available) return { ok: false, message: 'Sign in with Google needs Google Play services, which this phone doesn\'t have.' };
    try {
      await this.token(true);
      const name = await this.client.myChannel().catch(() => null);
      this.state = { ...this.state, signedIn: true, name };
      await this.save();
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
    return { ok: true, message: this.state.name ? `Signed in as ${this.state.name}. Choose what to import.` : 'Signed in. Choose what to import.' };
  }

  async signOut() {
    await this.loaded;
    // Keep what was imported (and the playlist links, so importing again updates the same playlists).
    this.state = { ...this.state, signedIn: false, name: null };
    this.importer.clearError();
    await this.save();
  }

  private async need() {
    await this.loaded;
    if (!this.state.signedIn) throw new Error('Sign in with Google first');
  }

  async importChoices() { await this.need(); return this.importer.choices(); }
  async importSelected(ids: string[]) { await this.need(); return this.importer.importSelected(ids); }
  async updatePlaylist(appId: number, remoteId: string) { await this.need(); await this.importer.updatePlaylist(appId, remoteId); }
}

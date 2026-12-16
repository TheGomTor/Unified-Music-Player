import { SoundCloudClient, type SoundCloudPage, type SoundCloudPlaylist, type SoundCloudUser, type Track } from '@ump/core';
import type { KeyValueStore } from './kv';
import { EMPTY_IMPORT, PlaylistImport, type ImportState, type ImportWriter } from './playlistImport';
import type { ImportChoice, SoundCloudSource, SoundCloudStatus } from './types';
import { logError } from '../log/errorLog';

const ID_KEY = 'soundcloud.clientId.v1';
const SETTINGS_KEY = 'settings.soundcloud.v1';
const CACHE_SIZE = 40;

interface Settings extends ImportState { profile: { id: number; name: string; url: string } | null }

export interface SoundCloudDeps {
  kv: KeyValueStore;
  fetch?: typeof fetch;
  baseUrl?: string;
  siteUrl?: string;
  /** Hands each newly found client ID to the phone's stream proxy (SoundCloudPlugin). */
  native?: { setClientId(o: { id: string }): Promise<unknown>; lastError?(o: { id: string }): Promise<{ reason?: string | null }> } | null;
  now?: () => number;
}

/**
 * SoundCloud for Tunebridge 2: search, playlists, artists and a picked import of a public profile's likes and
 * playlists. No sign-in: it uses the client ID soundcloud.com's own player uses (core `SoundCloudClient` finds it and
 * finds a new one when it's refused). Songs play through our own player via the phone's /_ump_sc_/ proxy.
 */
export class SoundCloudService implements SoundCloudSource {
  private client: SoundCloudClient;
  private loaded: Promise<void>;
  private settings: Settings = { ...EMPTY_IMPORT, profile: null };
  private cache = new Map<string, unknown>();
  private listeners = new Set<() => void>();
  private writer: ImportWriter | null = null;
  private importer: PlaylistImport;

  constructor(private deps: SoundCloudDeps) {
    this.client = new SoundCloudClient({ fetch: deps.fetch, baseUrl: deps.baseUrl, siteUrl: deps.siteUrl, onClientId: (id) => void this.keepId(id) });
    this.loaded = (async () => {
      const id = await deps.kv.get<string>(ID_KEY).catch(() => null);
      if (id) { this.client = new SoundCloudClient({ fetch: deps.fetch, baseUrl: deps.baseUrl, siteUrl: deps.siteUrl, clientId: id, onClientId: (n) => void this.keepId(n) }); void deps.native?.setClientId({ id }).catch(() => {}); }
      const s = await deps.kv.get<Settings>(SETTINGS_KEY).catch(() => null);
      if (s) this.settings = { ...EMPTY_IMPORT, ...s };
    })();
    this.importer = new PlaylistImport('soundcloud', {
      likedName: 'Liked songs',
      likedCount: async () => null,
      liked: async (p) => { const id = this.profileId(); const t = await this.client.userLikes(id); p(t.length, t.length); return t; },
      playlists: async () => (await this.client.userPlaylists(this.profileId())).map((pl) => ({ id: String(pl.id), name: pl.title, count: pl.trackCount })),
      playlistTracks: async (id) => (await this.client.playlist(Number(id))).tracks,
    }, () => this.writer, {
      get: () => this.settings,
      set: async (st) => { this.settings = { ...this.settings, ...st, profile: this.settings.profile }; await this.deps.kv.set(SETTINGS_KEY, this.settings); },
    }, () => this.changed(), () => (this.deps.now ?? Date.now)());
  }

  attach(writer: ImportWriter) { this.writer = writer; }

  private async keepId(id: string) {
    await this.deps.kv.set(ID_KEY, id).catch(() => {});
    await this.deps.native?.setClientId({ id }).catch((e: Error) => logError('soundcloud', `Couldn't hand the client ID to the player: ${e.message}`));
  }

  private profileId(): number {
    if (!this.settings.profile) throw new Error('Add your SoundCloud profile link first');
    return this.settings.profile.id;
  }

  subscribe(cb: () => void) { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; }
  private changed() { for (const cb of this.listeners) cb(); }

  async playbackError(trackId: string): Promise<string | null> {
    const id = trackId.startsWith('soundcloud:') ? trackId.slice('soundcloud:'.length) : '';
    if (!id || !this.deps.native?.lastError) return null;
    try { return (await this.deps.native.lastError({ id })).reason ?? null; } catch { return null; }
  }

  async status(): Promise<SoundCloudStatus> {
    await this.loaded;
    return { profile: this.settings.profile, import: this.importer.progress() };
  }

  async setProfile(link: string): Promise<{ ok: boolean; message: string }> {
    await this.loaded;
    try {
      const u = await this.client.resolveProfile(link);
      this.settings = { ...this.settings, profile: { id: u.id, name: u.name, url: u.url } };
      await this.deps.kv.set(SETTINGS_KEY, this.settings);
      this.changed();
      return { ok: true, message: `Found ${u.name}` };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  }

  async removeProfile() {
    await this.loaded;
    this.settings = { ...this.settings, profile: null };
    await this.deps.kv.set(SETTINGS_KEY, this.settings);
    this.changed();
  }

  async importChoices(): Promise<ImportChoice[]> {
    await this.loaded;
    this.profileId();
    return this.importer.choices();
  }

  async importSelected(ids: string[]) { await this.loaded; return this.importer.importSelected(ids); }
  async updatePlaylist(appId: number, remoteId: string) { await this.loaded; return this.importer.updatePlaylist(appId, remoteId); }

  searchTracks(q: string, offset = 0): Promise<SoundCloudPage<Track>> {
    return this.cached(`tracks\u0000${q}\u0000${offset}`, q, () => this.client.searchTracks(q.trim(), offset), { items: [], next: null });
  }
  searchPlaylists(q: string, offset = 0): Promise<SoundCloudPage<SoundCloudPlaylist>> {
    return this.cached(`playlists\u0000${q}\u0000${offset}`, q, () => this.client.searchPlaylists(q.trim(), offset), { items: [], next: null });
  }
  searchUsers(q: string, offset = 0): Promise<SoundCloudPage<SoundCloudUser>> {
    return this.cached(`users\u0000${q}\u0000${offset}`, q, () => this.client.searchUsers(q.trim(), offset), { items: [], next: null });
  }
  playlist(id: number) { return this.cached(`playlist\u0000${id}`, 'x', () => this.client.playlist(id), null as never); }
  user(id: number) { return this.cached(`user\u0000${id}`, 'x', () => this.client.user(id), null as never); }
  userTracks(id: number, offset = 0) { return this.cached(`usertracks\u0000${id}\u0000${offset}`, 'x', () => this.client.userTracks(id, offset), { items: [], next: null }); }
  userPlaylists(id: number) { return this.cached(`userlists\u0000${id}`, 'x', () => this.client.userPlaylists(id, 100), []); }

  /** Results are kept for the session (40 entries), so going back doesn't ask again. */
  private async cached<T>(key: string, q: string, run: () => Promise<T>, empty: T): Promise<T> {
    await this.loaded;
    if (!q.trim()) return empty;
    const ck = key.toLowerCase();
    const hit = this.cache.get(ck) as T | undefined;
    if (hit) { this.cache.delete(ck); this.cache.set(ck, hit); return hit; }
    const out = await run();
    this.cache.set(ck, out);
    while (this.cache.size > CACHE_SIZE) this.cache.delete(this.cache.keys().next().value!);
    return out;
  }
}

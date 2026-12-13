import { YouTubeClient, youtubeToTrack, type Track, type YouTubeAlbum, type YouTubeAlbumPage, type YouTubeSearchPage } from '@ump/core';
import type { YouTubeSource } from './types';
import type { SecretStore } from './device';

export const YOUTUBE_KEY_SECRET = 'youtube.apiKey';
const CACHE_SIZE = 30;

export interface YouTubeDeps {
  secrets: SecretStore;
  fetch?: typeof fetch;
  /** Sent with every API call so a key restricted to this Android app (package + signing SHA-1) works. */
  headers?: Record<string, string>;
  baseUrl?: string;
}

/**
 * YouTube Music search for the on-device backend. The API key lives in the Android Keystore
 * (SecretStore), like the Subsonic password; it's never written to IndexedDB or the repo.
 */
export class YouTubeService implements YouTubeSource {
  private client: YouTubeClient | null = null;
  private loaded: Promise<void>;
  /** query+page → results; YouTube search costs 100 of the 10,000 free daily quota units. */
  private cache = new Map<string, unknown>();
  private listeners = new Set<() => void>();

  constructor(private deps: YouTubeDeps) {
    this.loaded = deps.secrets.get(YOUTUBE_KEY_SECRET).then((k) => { if (k) this.client = this.make(k); }).catch(() => {});
  }

  private make(apiKey: string) {
    return new YouTubeClient({ apiKey, headers: this.deps.headers, baseUrl: this.deps.baseUrl }, this.deps.fetch);
  }

  async hasKey() { await this.loaded; return this.client !== null; }

  subscribe(cb: () => void) { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; }
  private changed() { for (const cb of this.listeners) cb(); }

  async saveKey(apiKey: string) {
    await this.loaded;
    const key = apiKey.trim();
    if (!key) return { ok: false, message: 'Paste your YouTube Data API key' };
    if (/\s/.test(key)) return { ok: false, message: 'The key should be one word with no spaces — check it was copied completely' };
    const client = this.make(key);
    try { await client.test(); } catch (e) { return { ok: false, message: (e as Error).message }; }
    await this.deps.secrets.set(YOUTUBE_KEY_SECRET, key);
    this.client = client;
    this.cache.clear();
    this.changed();
    return { ok: true, message: 'YouTube Music search is ready' };
  }

  async removeKey() {
    await this.loaded;
    await this.deps.secrets.remove(YOUTUBE_KEY_SECRET);
    this.client = null;
    this.cache.clear();
    this.changed();
  }

  search(query: string, pageToken?: string | null): Promise<YouTubeSearchPage> {
    return this.cached('songs', query, pageToken, (c, q) => c.search(q, pageToken));
  }

  searchAlbums(query: string, pageToken?: string | null): Promise<YouTubeAlbumPage> {
    return this.cached('albums', query, pageToken, (c, q) => c.searchAlbums(q, pageToken));
  }

  async albumTracks(album: YouTubeAlbum): Promise<Track[]> {
    const songs = await this.cached('album', album.playlistId, null, (c) => c.albumSongs(album.playlistId));
    return songs.map((v, i) => youtubeToTrack(v, { title: album.title, artist: album.artist, trackNo: i + 1 }));
  }

  /** Every result is cached per kind/query/page for the session (LRU, 30 entries) to save quota. */
  private async cached<T>(kind: string, query: string, pageToken: string | null | undefined, run: (c: YouTubeClient, q: string) => Promise<T>): Promise<T> {
    await this.loaded;
    if (!this.client) throw new Error('Add your YouTube API key in Settings first');
    const q = query.trim().replace(/\s+/g, ' ');
    if (!q) return { items: [], nextPageToken: null } as T;
    const ck = `${kind}\u0000${q.toLowerCase()}\u0000${pageToken ?? ''}`;
    const hit = this.cache.get(ck) as T | undefined;
    if (hit) { this.cache.delete(ck); this.cache.set(ck, hit); return hit; }
    const out = await run(this.client, q);
    this.cache.set(ck, out);
    while (this.cache.size > CACHE_SIZE) this.cache.delete(this.cache.keys().next().value!);
    return out;
  }
}

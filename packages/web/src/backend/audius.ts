import { AudiusClient, type AudiusPage, type AudiusPlaylist, type AudiusUser, type Track } from '@ump/core';
import type { AudiusSource } from './types';

const CACHE_SIZE = 40;

export interface AudiusDeps {
  fetch?: typeof fetch;
  baseUrl?: string;
}

/**
 * Audius: search, playlists/albums and artists through its free public API (no key, no sign-in). Songs play in our
 * own player through the phone's /_ump_audius_/<id> proxy. Results are kept for the session so going back is instant.
 */
export class AudiusService implements AudiusSource {
  private client: AudiusClient;
  private cache = new Map<string, unknown>();

  constructor(deps: AudiusDeps = {}) {
    this.client = new AudiusClient({ fetch: deps.fetch, baseUrl: deps.baseUrl });
  }

  searchTracks(q: string, offset = 0): Promise<AudiusPage<Track>> {
    return this.cached(`tracks\u0000${q}\u0000${offset}`, q, () => this.client.searchTracks(q.trim(), offset), { items: [], next: null });
  }
  searchPlaylists(q: string, offset = 0): Promise<AudiusPage<AudiusPlaylist>> {
    return this.cached(`playlists\u0000${q}\u0000${offset}`, q, () => this.client.searchPlaylists(q.trim(), offset), { items: [], next: null });
  }
  searchUsers(q: string, offset = 0): Promise<AudiusPage<AudiusUser>> {
    return this.cached(`users\u0000${q}\u0000${offset}`, q, () => this.client.searchUsers(q.trim(), offset), { items: [], next: null });
  }
  playlist(id: string) { return this.cached(`playlist\u0000${id}`, 'x', () => this.client.playlist(id), null as never); }
  user(id: string) { return this.cached(`user\u0000${id}`, 'x', () => this.client.user(id), null as never); }
  userTracks(id: string, offset = 0) { return this.cached(`usertracks\u0000${id}\u0000${offset}`, 'x', () => this.client.userTracks(id, offset), { items: [], next: null }); }
  userPlaylists(id: string) { return this.cached(`userlists\u0000${id}`, 'x', () => this.client.userPlaylists(id), []); }

  private async cached<T>(key: string, q: string, run: () => Promise<T>, empty: T): Promise<T> {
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

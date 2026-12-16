import { MixcloudClient, type MixcloudPage, type MixcloudUser, type Track } from '@ump/core';
import type { MixcloudSource } from './types';

const CACHE_SIZE = 40;

export interface MixcloudDeps { fetch?: typeof fetch; baseUrl?: string }

/**
 * Mixcloud: mix and DJ search and DJ uploads through its public API (no key, no sign-in). Mixes play in Mixcloud's own
 * widget player (mixcloud/widgetPlayer.ts). Results are kept for the session so going back is instant.
 */
export class MixcloudService implements MixcloudSource {
  private client: MixcloudClient;
  private cache = new Map<string, unknown>();

  constructor(deps: MixcloudDeps = {}) {
    this.client = new MixcloudClient({ fetch: deps.fetch, baseUrl: deps.baseUrl });
  }

  searchMixes(q: string, offset = 0): Promise<MixcloudPage<Track>> {
    return this.cached(`mixes\u0000${q}\u0000${offset}`, q, () => this.client.searchMixes(q.trim(), offset), { items: [], next: null });
  }
  searchUsers(q: string, offset = 0): Promise<MixcloudPage<MixcloudUser>> {
    return this.cached(`users\u0000${q}\u0000${offset}`, q, () => this.client.searchUsers(q.trim(), offset), { items: [], next: null });
  }
  user(username: string) { return this.cached(`user\u0000${username}`, 'x', () => this.client.user(username), null as never); }
  userMixes(username: string, offset = 0) { return this.cached(`usermixes\u0000${username}\u0000${offset}`, 'x', () => this.client.userMixes(username, offset), { items: [], next: null }); }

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

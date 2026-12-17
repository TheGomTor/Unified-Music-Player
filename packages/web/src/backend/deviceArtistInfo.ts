import { ArtistInfoClient, ArtistInfoService, DeezerClient, SimilarService, type ArtistInfoAnswer, type ArtistInfoClientOptions, type ArtistInfoRecord, type LookupRecord, type SimilarAnswer, type SimilarMusic } from '@ump/core';
import type { KeyValueStore } from './kv';

export interface ArtistInfoOptions { online: boolean; wifiOnly: boolean }
const OPTIONS_KEY = 'settings.artistInfo.v1';
const cacheKey = (key: string) => `artistInfo.${key}`;
const similarKey = (key: string) => `similar.${key}`;

/**
 * Artist pages' bio, facts and discography on the phone: looked up when an artist page opens, kept in IndexedDB
 * (`artistInfo.<name key>`) and looked up again after 30 days. Settings › Artist info turns lookups off or to Wi-Fi only.
 */
export class DeviceArtistInfo {
  options: ArtistInfoOptions = { online: true, wifiOnly: false };
  private service: ArtistInfoService;
  private similarService: SimilarService;

  constructor(private deps: {
    kv: KeyValueStore;
    fetch?: typeof fetch;
    now?: () => number;
    connectionType?: () => string | undefined;
    client?: Omit<ArtistInfoClientOptions, 'fetch' | 'now'>;
    deezerUrl?: string;
  }) {
    this.service = new ArtistInfoService({
      client: new ArtistInfoClient({ ...deps.client, fetch: deps.fetch, now: deps.now }),
      now: deps.now,
      blocked: () => this.blocked(),
      store: {
        get: (key) => deps.kv.get<ArtistInfoRecord>(cacheKey(key)),
        set: (key, record) => deps.kv.set(cacheKey(key), record),
      },
    });
    // Similar music (Deezer) follows the same switch: one place to turn online artist lookups off.
    this.similarService = new SimilarService({
      client: new DeezerClient({ fetch: deps.fetch, baseUrl: deps.deezerUrl }),
      now: deps.now,
      blocked: () => this.blocked(),
      store: {
        get: (key) => deps.kv.get<LookupRecord<SimilarMusic>>(similarKey(key)),
        set: (key, record) => deps.kv.set(similarKey(key), record),
      },
    });
  }

  async load() {
    const o = await this.deps.kv.get<Partial<ArtistInfoOptions>>(OPTIONS_KEY);
    this.options = { online: o?.online !== false, wifiOnly: o?.wifiOnly === true };
  }

  async setOptions(o: Partial<ArtistInfoOptions>) {
    this.options = { ...this.options, ...o };
    await this.deps.kv.set(OPTIONS_KEY, this.options);
  }

  get(name: string): Promise<ArtistInfoAnswer> { return this.service.get(name); }
  similar(name: string): Promise<SimilarAnswer> { return this.similarService.get(name); }

  /** Why online artist lookups may not run now (off, or Wi-Fi only on mobile data); null = they may. Genres follow it too. */
  blocked(): string | null {
    if (!this.options.online) return 'Artist info is off (Settings › Artist info)';
    const type = this.deps.connectionType?.();
    if (this.options.wifiOnly && type && type !== 'wifi' && type !== 'ethernet') return 'Artist info is looked up on Wi-Fi only (Settings › Artist info)';
    return null;
  }
}

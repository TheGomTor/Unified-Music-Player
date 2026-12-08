import { SubsonicClient, type SubsonicClientConfig, type SubsonicSong } from '@ump/core';
import type { LibraryRepository, CatalogRecord } from '../library/repository';
import { MIME_BY_EXT, type Artwork, type ArtworkOptions, type MusicProvider, type ProviderStatus, type RefreshResult, type StreamSource } from './types';

/**
 * Server-side Subsonic provider (Navidrome, Airsonic-Advanced, Gonic, ...).
 *
 * The protocol client (salted-token auth, catalog paging with album-walk fallback,
 * stream/cover URLs) lives in @ump/core and is shared with the mobile app. Here the
 * credentials come from env vars and stay server-side: the browser only hits our proxy.
 */
export interface SubsonicConfig extends SubsonicClientConfig {
  /** Safety cap on catalog size synced into the local index. */
  maxTracks?: number;
  fetchImpl?: typeof fetch;
}

export type { SubsonicSong };

export class SubsonicProvider implements MusicProvider {
  readonly id = 'subsonic';
  readonly kind = 'streaming' as const;
  readonly displayName: string;
  readonly client: SubsonicClient;

  constructor(private cfg: SubsonicConfig, displayName = 'Subsonic / Navidrome') {
    this.displayName = displayName;
    this.client = new SubsonicClient(cfg, cfg.fetchImpl);
  }

  /** Build an authenticated REST URL. Exposed for tests; never sent to clients. */
  buildUrl(method: string, params: Record<string, string | number | undefined> = {}, salt?: string): string {
    return this.client.buildUrl(method, params, salt);
  }

  async status(): Promise<ProviderStatus> {
    try { return { available: true, message: await this.client.ping() }; }
    catch (e) { return { available: false, message: (e as Error).message }; }
  }

  toRecord(s: SubsonicSong): CatalogRecord { return this.client.toRecord(s, this.id); }

  songs() { return this.client.songs(); }

  async refresh(repo: LibraryRepository): Promise<RefreshResult> {
    const t0 = Date.now();
    const existing = repo.stats().byProvider[this.id] ?? 0;
    const gen = repo.nextGeneration(this.id);
    const max = this.cfg.maxTracks ?? 50000;
    const errors: string[] = [];
    let total = 0;
    let buf: CatalogRecord[] = [];
    try {
      for await (const s of this.songs()) {
        buf.push(this.toRecord(s));
        total++;
        if (buf.length >= 500) { repo.upsertMany(buf, gen); buf = []; }
        if (total >= max) { errors.push(`stopped at SUBSONIC_MAX_TRACKS=${max}`); break; }
      }
      repo.upsertMany(buf, gen);
    } catch (e) {
      // Keep the previous catalog intact if the sync fails midway.
      return { providerId: this.id, added: 0, updated: 0, removed: 0, total: existing, errors: [(e as Error).message], durationMs: Date.now() - t0 };
    }
    const removed = errors.length ? 0 : repo.prune(this.id, gen);
    return { providerId: this.id, added: Math.max(0, total - existing + removed), updated: Math.min(existing - removed, total), removed, total, errors, durationMs: Date.now() - t0 };
  }

  async resolveStream(sourceId: string): Promise<StreamSource> {
    const tf = this.cfg.transcodeFormat;
    return { type: 'remote', url: this.client.streamUrl(sourceId), mimeType: tf ? MIME_BY_EXT[tf] : undefined };
  }

  async getArtwork(sourceId: string, opts: ArtworkOptions = {}): Promise<Artwork | null> {
    return this.client.fetchCoverArt(opts.artworkRef ?? sourceId, opts.size ?? 300);
  }
}

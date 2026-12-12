import crypto from 'node:crypto';
import { CoverArtClient, fetchMissingArt, type ArtStatus, type CoverArtClientOptions } from '@ump/core';
import type { LibraryRepository } from './repository';

/**
 * Downloads covers for songs that have none (MusicBrainz + Cover Art Archive) after each scan.
 * One run at a time; a request while running schedules exactly one more run afterwards.
 */
export class ArtService {
  private running: Promise<void> | null = null;
  private again = false;
  private lastRunAt: string | null = null;
  private lastError: string | null = null;
  private readonly client: CoverArtClient;

  constructor(private repo: LibraryRepository, readonly enabled: boolean, clientOptions: CoverArtClientOptions = {}) {
    this.client = new CoverArtClient({ userAgent: 'UnifiedMusicPlayer/0.1 (self-hosted music player)', ...clientOptions });
  }

  status(): ArtStatus {
    return { enabled: this.enabled, running: this.running !== null, ...this.repo.artCounts(), lastRunAt: this.lastRunAt, lastError: this.lastError };
  }

  /** Start a run (no-op when disabled). Resolves when this and any queued run finish. */
  run(): Promise<void> {
    if (!this.enabled) return Promise.resolve();
    if (this.running) { this.again = true; return this.running; }
    this.running = (async () => {
      do {
        this.again = false;
        try {
          const r = await fetchMissingArt(this.repo.browseTracks(), {
            getLookup: (k) => this.repo.getArtLookup(k),
            putLookup: (l) => this.repo.putArtLookup(l),
            saveImage: async (img) => {
              const hash = crypto.createHash('sha1').update(img.data).digest('hex');
              this.repo.putArtwork(hash, img.mime, img.data);
              return hash;
            },
            assign: (ids, hash) => this.repo.assignArt(ids, hash),
          }, this.client);
          this.lastError = r.error;
        } catch (e) {
          this.lastError = (e as Error).message;
        }
        this.lastRunAt = new Date().toISOString();
      } while (this.again);
    })().finally(() => { this.running = null; });
    return this.running;
  }
}

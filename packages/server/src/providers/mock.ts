import type { LibraryRepository } from '../library/repository';
import { ProviderError, type Artwork, type MusicProvider, type ProviderStatus, type RefreshResult, type StreamSource } from './types';
import { DEMO_CATALOG, demoCoverSvg, synthesizeWav as coreSynthesizeWav, type DemoTrackDef } from '@ump/core';

/**
 * Demo "streaming service" that needs no network or credentials.
 * Catalog, audio synthesis and covers live in @ump/core (shared with the mobile app);
 * this provider adds the server-side behaviour: catalog sync, availability toggle and
 * optional latency for testing.
 */
export type MockTrackDef = DemoTrackDef;
export const MOCK_CATALOG = DEMO_CATALOG;

/** Server-side helper returning a Buffer (the stream route sends Buffers). */
export function synthesizeWav(sourceId: string, durationSec: number): Buffer {
  const u = coreSynthesizeWav(sourceId, durationSec);
  return Buffer.from(u.buffer, u.byteOffset, u.byteLength);
}

export class MockStreamingProvider implements MusicProvider {
  readonly id = 'mock';
  readonly kind = 'streaming' as const;
  readonly displayName = 'Demo Stream (mock)';
  /** Toggle to simulate an outage in tests/UI. */
  online = true;
  private cache = new Map<string, Buffer>();

  constructor(private opts: { latencyMs?: number; catalog?: MockTrackDef[] } = {}) {}

  private get catalog() { return this.opts.catalog ?? MOCK_CATALOG; }

  private async delay() {
    if (this.opts.latencyMs) await new Promise((r) => setTimeout(r, this.opts.latencyMs));
    if (!this.online) throw new ProviderError('demo stream is offline', 503);
  }

  private def(sourceId: string): MockTrackDef {
    const d = this.catalog.find((t) => t.sourceId === sourceId);
    if (!d) throw new ProviderError('unknown demo track', 404);
    return d;
  }

  async status(): Promise<ProviderStatus> {
    return this.online ? { available: true, message: `${this.catalog.length} demo tracks (synthesized audio)` } : { available: false, message: 'offline (simulated)' };
  }

  async refresh(repo: LibraryRepository): Promise<RefreshResult> {
    const t0 = Date.now();
    await this.delay();
    const before = repo.stats().byProvider[this.id] ?? 0;
    const gen = repo.nextGeneration(this.id);
    repo.upsertMany(this.catalog.map((d) => ({
      providerId: this.id, sourceId: d.sourceId, kind: 'streaming', title: d.title, artist: d.artist, album: d.album,
      trackNo: d.trackNo, durationSec: d.durationSec, genre: d.genre, year: d.year, format: 'wav', artworkRef: d.sourceId,
    })), gen);
    const removed = repo.prune(this.id, gen);
    const total = this.catalog.length;
    return { providerId: this.id, added: Math.max(0, total - before + removed), updated: Math.min(before - removed, total), removed, total, errors: [], durationMs: Date.now() - t0 };
  }

  async resolveStream(sourceId: string): Promise<StreamSource> {
    const d = this.def(sourceId);
    await this.delay();
    let data = this.cache.get(sourceId);
    if (!data) {
      data = synthesizeWav(sourceId, d.durationSec);
      if (this.cache.size >= 6) this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(sourceId, data);
    }
    return { type: 'buffer', data, mimeType: 'audio/wav' };
  }

  async getArtwork(sourceId: string): Promise<Artwork | null> {
    const d = this.def(sourceId);
    return { mime: 'image/svg+xml', data: Buffer.from(demoCoverSvg(d.album, d.artist, d.album)) };
  }
}

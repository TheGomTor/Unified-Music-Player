import type { LibraryRepository } from '../library/repository';
import { ProviderError, type Artwork, type MusicProvider, type ProviderStatus, type RefreshResult, type StreamSource } from './types';
import { mulberry32 } from '@ump/core';

/**
 * Demo "streaming service" that needs no network or credentials.
 * Its catalog is fixed; audio is synthesized on demand as WAV (short generative
 * arpeggios) and covers are generated SVGs. It behaves like a remote source:
 * catalog sync, availability toggle and optional latency for testing.
 */
export interface MockTrackDef { sourceId: string; title: string; artist: string; album: string; trackNo: number; durationSec: number; genre: string; year: number }

const ALBUMS: { artist: string; album: string; genre: string; year: number; titles: string[] }[] = [
  { artist: 'Demo Stream Collective', album: 'Signal & Noise', genre: 'Ambient', year: 2024, titles: ['First Light', 'Carrier Wave', 'Static Bloom', 'Low Orbit'] },
  { artist: 'The Mock Ensemble', album: 'Placeholder Suite', genre: 'Electronic', year: 2023, titles: ['Lorem Ipsum', 'Dolor Sit', 'Amet Groove', 'Consectetur'] },
  { artist: 'Aurora Lane', album: 'Live from the Cloud', genre: 'Synthwave', year: 2025, titles: ['Neon Rain (Live)', 'Midnight Relay', 'Afterglow'] },
];

export const MOCK_CATALOG: MockTrackDef[] = ALBUMS.flatMap((a, ai) =>
  a.titles.map((title, ti) => ({
    sourceId: `demo-${ai + 1}-${ti + 1}`, title, artist: a.artist, album: a.album, trackNo: ti + 1,
    durationSec: 24 + ((ai * 7 + ti * 5) % 4) * 6, genre: a.genre, year: a.year,
  })),
);

const SAMPLE_RATE = 22050;

function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** 16-bit mono PCM WAV with a gentle generative arpeggio + bass. Deterministic per id. */
export function synthesizeWav(sourceId: string, durationSec: number, sampleRate = SAMPLE_RATE): Buffer {
  const rand = mulberry32(hashSeed(sourceId));
  const n = Math.floor(durationSec * sampleRate);
  const header = 44;
  const buf = Buffer.alloc(header + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24); buf.writeUInt32LE(sampleRate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);

  const root = 196 * Math.pow(2, Math.floor(rand() * 7) / 12); // G3..C#4
  const scale = [0, 2, 4, 7, 9, 12, 14, 16];
  const progression = [0, 5, -3, 7]; // chord roots in semitones (I–IV–vi–V feel)
  const bpm = 84 + Math.floor(rand() * 40);
  const noteLen = (60 / bpm) / 2; // eighth notes
  const pattern = Array.from({ length: 8 }, () => scale[Math.floor(rand() * scale.length)]);
  const twoPi = Math.PI * 2;
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const step = Math.floor(t / noteLen);
    const bar = Math.floor(step / 8) % progression.length;
    const tn = t - step * noteLen;
    const semis = pattern[step % 8] + progression[bar];
    const f = root * Math.pow(2, semis / 12);
    const env = Math.exp(-tn * 6) * Math.min(1, tn * 200);
    const lead = Math.sin(twoPi * f * t) * 0.6 + Math.sin(twoPi * f * 2 * t) * 0.15;
    const bassF = (root / 2) * Math.pow(2, progression[bar] / 12);
    const bass = Math.sin(twoPi * bassF * t) * 0.25;
    // Fade in/out so track boundaries are clean.
    const fade = Math.min(1, t / 0.05, (durationSec - t) / 0.4);
    const v = (lead * env + bass) * 0.45 * Math.max(0, fade);
    buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(v * 32767))), header + i * 2);
  }
  return buf;
}

function coverSvg(title: string, artist: string, seed: string): string {
  const h1 = hashSeed(seed) % 360;
  const h2 = (h1 + 60 + (hashSeed(artist) % 120)) % 360;
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300" width="300" height="300">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${h1},70%,45%)"/><stop offset="1" stop-color="hsl(${h2},70%,25%)"/></linearGradient></defs>
<rect width="300" height="300" fill="url(#g)"/>
<circle cx="230" cy="70" r="90" fill="rgba(255,255,255,0.08)"/>
<text x="20" y="250" font-family="system-ui,sans-serif" font-size="22" font-weight="700" fill="#fff">${esc(title).slice(0, 24)}</text>
<text x="20" y="278" font-family="system-ui,sans-serif" font-size="15" fill="rgba(255,255,255,0.8)">${esc(artist).slice(0, 32)}</text>
</svg>`;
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
    return { mime: 'image/svg+xml', data: Buffer.from(coverSvg(d.album, d.artist, d.album)) };
  }
}

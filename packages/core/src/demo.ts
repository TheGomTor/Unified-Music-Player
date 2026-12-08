import { mulberry32 } from './random';

/**
 * Demo "streaming" catalog shared by the server's MockStreamingProvider and the
 * mobile app's on-device demo provider. Audio is synthesized (deterministic per id),
 * covers are generated SVGs, so it needs no network or credentials.
 */
export interface DemoTrackDef { sourceId: string; title: string; artist: string; album: string; trackNo: number; durationSec: number; genre: string; year: number }

const ALBUMS: { artist: string; album: string; genre: string; year: number; titles: string[] }[] = [
  { artist: 'Demo Stream Collective', album: 'Signal & Noise', genre: 'Ambient', year: 2024, titles: ['First Light', 'Carrier Wave', 'Static Bloom', 'Low Orbit'] },
  { artist: 'The Mock Ensemble', album: 'Placeholder Suite', genre: 'Electronic', year: 2023, titles: ['Lorem Ipsum', 'Dolor Sit', 'Amet Groove', 'Consectetur'] },
  { artist: 'Aurora Lane', album: 'Live from the Cloud', genre: 'Synthwave', year: 2025, titles: ['Neon Rain (Live)', 'Midnight Relay', 'Afterglow'] },
];

export const DEMO_CATALOG: DemoTrackDef[] = ALBUMS.flatMap((a, ai) =>
  a.titles.map((title, ti) => ({
    sourceId: `demo-${ai + 1}-${ti + 1}`, title, artist: a.artist, album: a.album, trackNo: ti + 1,
    durationSec: 24 + ((ai * 7 + ti * 5) % 4) * 6, genre: a.genre, year: a.year,
  })),
);

export const DEMO_SAMPLE_RATE = 22050;

export function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** 16-bit mono PCM WAV with a gentle generative arpeggio + bass. Deterministic per id. */
export function synthesizeWav(sourceId: string, durationSec: number, sampleRate = DEMO_SAMPLE_RATE): Uint8Array {
  const rand = mulberry32(hashSeed(sourceId));
  const n = Math.floor(durationSec * sampleRate);
  const header = 44;
  const out = new Uint8Array(header + n * 2);
  const v = new DataView(out.buffer);
  const ascii = (off: number, s: string) => { for (let i = 0; i < s.length; i++) out[off + i] = s.charCodeAt(i); };
  ascii(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); ascii(8, 'WAVE');
  ascii(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  ascii(36, 'data'); v.setUint32(40, n * 2, true);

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
    const f = root * Math.pow(2, (pattern[step % 8] + progression[bar]) / 12);
    const env = Math.exp(-tn * 6) * Math.min(1, tn * 200);
    const lead = Math.sin(twoPi * f * t) * 0.6 + Math.sin(twoPi * f * 2 * t) * 0.15;
    const bass = Math.sin(twoPi * (root / 2) * Math.pow(2, progression[bar] / 12) * t) * 0.25;
    const fade = Math.min(1, t / 0.05, (durationSec - t) / 0.4); // clean track boundaries
    const s = (lead * env + bass) * 0.45 * Math.max(0, fade);
    v.setInt16(header + i * 2, Math.max(-32767, Math.min(32767, Math.round(s * 32767))), true);
  }
  return out;
}

export function demoCoverSvg(title: string, artist: string, seed: string): string {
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

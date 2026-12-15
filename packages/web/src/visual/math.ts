/** Visualizer helpers (pure, so they can be tested without a canvas). */

export type VisualStyle = 'bars' | 'ring' | 'wave' | 'glow';
export const VISUAL_STYLES: { id: VisualStyle; label: string }[] = [
  { id: 'bars', label: 'Bars' }, { id: 'ring', label: 'Ring' }, { id: 'wave', label: 'Wave' }, { id: 'glow', label: 'Glow' },
];
export const VISUAL_KEY = 'ump.visualizer.v1';

export function readVisualStyle(storage: Pick<Storage, 'getItem'> | null = globalThis.localStorage ?? null): VisualStyle {
  try {
    const v = JSON.parse(storage?.getItem(VISUAL_KEY) ?? 'null') as { style?: string } | null;
    return VISUAL_STYLES.some((s) => s.id === v?.style) ? (v!.style as VisualStyle) : 'bars';
  } catch { return 'bars'; }
}
export function saveVisualStyle(style: VisualStyle, storage: Pick<Storage, 'setItem'> | null = globalThis.localStorage ?? null) {
  try { storage?.setItem(VISUAL_KEY, JSON.stringify({ style })); } catch { /* full or blocked: keep it for this session */ }
}

/**
 * Groups a spectrum (0–255 per bin, bin 0 = 0 Hz, last bin = half the sample rate) into `count` levels 0..1,
 * spaced like hearing (logarithmic) from about 40 Hz to 16 kHz, so the bass doesn't take one bar and the treble half.
 */
export function barLevels(spec: ArrayLike<number>, count: number, sampleRate = 48000): number[] {
  const n = spec.length;
  if (!n || count <= 0) return [];
  const hzPerBin = sampleRate / 2 / n;
  const lo = Math.max(1, Math.floor(40 / hzPerBin));
  const hi = Math.min(n - 1, Math.ceil(16000 / hzPerBin));
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const a = Math.floor(lo * (hi / lo) ** (i / count));
    const b = Math.max(a + 1, Math.floor(lo * (hi / lo) ** ((i + 1) / count)));
    let peak = 0;
    for (let k = a; k < b && k < n; k++) if (spec[k] > peak) peak = spec[k];
    out.push(peak / 255);
  }
  return out;
}

/** How hard the bass hits right now, 0..1 (40–160 Hz), for the glow's pulse and its particles. */
export function bassLevel(spec: ArrayLike<number>, sampleRate = 48000): number {
  const n = spec.length;
  if (!n) return 0;
  const hzPerBin = sampleRate / 2 / n;
  const a = Math.max(1, Math.floor(40 / hzPerBin)), b = Math.max(a + 1, Math.ceil(160 / hzPerBin));
  let sum = 0;
  for (let k = a; k < b && k < n; k++) sum += spec[k];
  return sum / (b - a) / 255;
}

/** Bars fall back slowly instead of dropping at once (each frame keeps at least `keep` of the last height). */
export function decay(prev: number[], next: number[], keep = 0.86): number[] {
  return next.map((v, i) => Math.max(v, (prev[i] ?? 0) * keep));
}

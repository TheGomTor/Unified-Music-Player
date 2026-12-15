import { describe, it, expect } from 'vitest';
import { barLevels, bassLevel, decay, readVisualStyle, saveVisualStyle } from '../src/visual/math';

describe('visualizer maths', () => {
  it('spreads bars like hearing and finds the loud ones', () => {
    const spec = new Uint8Array(1024);
    spec[3] = 255; // ~70 Hz
    spec[600] = 128; // ~14 kHz
    const bars = barLevels(spec, 32);
    expect(bars).toHaveLength(32);
    expect(bars.indexOf(1)).toBeGreaterThanOrEqual(0);
    expect(bars.indexOf(1)).toBeLessThan(8);
    expect(Math.max(...bars.slice(24))).toBeCloseTo(128 / 255);
    expect(bars.filter((b) => b > 0.9)).toHaveLength(1);
    expect(barLevels(new Uint8Array(0), 10)).toEqual([]);
  });
  it('measures the bass', () => {
    const spec = new Uint8Array(1024);
    expect(bassLevel(spec)).toBe(0);
    spec.fill(255, 1, 8);
    expect(bassLevel(spec)).toBe(1);
  });
  it('lets bars fall slowly', () => {
    expect(decay([1, 0.2], [0, 0.5], 0.5)).toEqual([0.5, 0.5]);
  });
  it('remembers the style, falling back to bars', () => {
    const m = new Map<string, string>();
    const st = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
    expect(readVisualStyle(st)).toBe('bars');
    saveVisualStyle('ring', st);
    expect(readVisualStyle(st)).toBe('ring');
    m.set('ump.visualizer.v1', '{"style":"lasers"}');
    expect(readVisualStyle(st)).toBe('bars');
  });
});

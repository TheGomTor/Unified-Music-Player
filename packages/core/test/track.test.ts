import { describe, it, expect } from 'vitest';
import { makeTrackId, parseTrackId, formatDuration } from '../src';

describe('track ids', () => {
  it('round-trips ids whose sourceId contains colons', () => {
    const id = makeTrackId('subsonic', 'a:b:c');
    expect(parseTrackId(id)).toEqual({ providerId: 'subsonic', sourceId: 'a:b:c' });
  });
  it('rejects malformed ids', () => {
    expect(() => parseTrackId('nocolon')).toThrow();
    expect(() => parseTrackId(':x')).toThrow();
    expect(() => parseTrackId('x:')).toThrow();
    expect(() => makeTrackId('a:b', 'c')).toThrow();
  });
});

describe('formatDuration', () => {
  it.each([[0, '0:00'], [65, '1:05'], [3725, '1:02:05'], [null, '--:--'], [NaN, '--:--'], [-1, '--:--']])('%s → %s', (i, o) => {
    expect(formatDuration(i as number | null)).toBe(o);
  });
});

import { describe, expect, it } from 'vitest';
import { isClearableCache, lyricsCacheId, planTidy, storageGroupOf, storedSize, ARTIST_CACHE_KEEP_MS } from '../src/storage';

describe('storage', () => {
  it('groups stored keys', () => {
    expect(storageGroupOf('catalog.v2.local')).toBe('library');
    expect(storageGroupOf('playlists.v1')).toBe('library');
    expect(storageGroupOf('art.img.abc')).toBe('covers');
    expect(storageGroupOf('settings.art.v1')).toBe('other');
    expect(storageGroupOf('lyrics.local:1')).toBe('lyrics');
    expect(storageGroupOf('similar.x')).toBe('artists');
    expect(storageGroupOf('listens.2026.v1')).toBe('history');
  });

  it('sizes values, binary by its length', () => {
    expect(storedSize({ data: new Uint8Array(500) })).toBeGreaterThanOrEqual(500);
    expect(storedSize('abcd')).toBe(4);
    expect(storedSize([1, 2])).toBeGreaterThan(16);
  });

  it('knows caches from fixes', () => {
    expect(lyricsCacheId('lyrics.youtube:a')).toBe('youtube:a');
    expect(lyricsCacheId('lyrics.fix.youtube:a')).toBeNull();
    expect(isClearableCache('lyrics.fix.x')).toBe(false);
    expect(isClearableCache('artistInfo.x')).toBe(true);
    expect(isClearableCache('settings.lyrics.v1')).toBe(false);
  });

  it('plans a tidy-up', () => {
    const now = 10 * ARTIST_CACHE_KEEP_MS;
    const plan = planTidy(['lyrics.a', 'lyrics.b', 'lyrics.fix.b', 'artistInfo.x', 'similar.y', 'similar.z'], new Set(['a']),
      (k) => (k === 'artistInfo.x' ? now - ARTIST_CACHE_KEEP_MS - 1 : k === 'similar.y' ? now - 1000 : null), now);
    expect(plan).toEqual({ lyrics: ['lyrics.b'], artists: ['artistInfo.x', 'similar.z'] });
  });
});

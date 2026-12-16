import { describe, expect, it } from 'vitest';
import { dueForDelete, isFolderFile } from '../src/components/removedAutoDelete';
import { CatalogStore } from '@ump/core';

describe('auto delete of removed songs', () => {
  it('picks songs removed more than 7 days ago', () => {
    const now = Date.parse('2026-12-14T12:00:00Z');
    const tracks = [
      { id: 'a', removedAt: '2026-12-07T11:59:00Z' }, // 7 days + 1 min
      { id: 'b', removedAt: '2026-12-07T12:01:00Z' }, // not quite 7 days
      { id: 'c', removedAt: '2026-11-01T00:00:00.000Z' },
      { id: 'd', removedAt: 'garbage' },
    ];
    expect(dueForDelete(tracks, now)).toEqual(['a', 'c']);
    expect(dueForDelete(tracks, now, 30)).toEqual(['c']);
  });
  it('knows songs from added folders, whose files Android deletes without asking', () => {
    expect(isFolderFile({ id: 'local:d0123456789abcdef', providerId: 'local' })).toBe(true);
    expect(isFolderFile({ id: 'local:1234', providerId: 'local' })).toBe(false);
    expect(isFolderFile({ id: 'youtube:d0123456789abcdef', providerId: 'youtube' })).toBe(false);
  });
  it('catalog remove forgets songs', () => {
    const c = new CatalogStore();
    c.upsert({ providerId: 'p', sourceId: '1', kind: 'remote', title: 'T', artist: 'A', album: 'B' } as never);
    expect(c.remove(['p:1', 'p:2'])).toBe(1);
    expect(c.get('p:1')).toBeNull();
  });
});

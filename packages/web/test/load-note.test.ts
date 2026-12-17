import { describe, it, expect } from 'vitest';
import { CatalogStore, type CatalogEntry } from '@ump/core';
import { loadNote } from '../src/backend/device';

const e = (id: string, over: Partial<CatalogEntry> = {}): CatalogEntry => ({
  id: `local:${id}`, providerId: 'local', sourceId: id, kind: 'local', title: `Song ${id}`, artist: 'A', album: 'B', ...over,
} as CatalogEntry);

describe('library load note', () => {
  it('says how many songs show and why the rest are hidden', () => {
    const c = new CatalogStore([
      e('1', { path: 'Music/a.mp3' }), e('2', { path: 'Music/b.mp3' }), e('3', { path: 'Music/c.mp3' }),
      e('4', { path: 'Old/d.mp3' }), e('5', { path: 'Recordings/e.m4a' }),
      { ...e('6'), id: 'spotify:6', providerId: 'spotify', kind: 'streaming' } as CatalogEntry,
    ]);
    c.setHidden(['local:3']); c.setHiddenFolders(['Old']); c.setHideRecordings(true); c.setHiddenProviders(['spotify']);
    const h = c.hiddenCounts();
    expect(h).toEqual({ shown: 2, removed: 1, services: 1, recordings: 1, folders: 1 });
    expect(h.shown).toBe(c.stats().total);
    expect(loadNote(1736, 297, { shown: 1734, removed: 2, services: 0, recordings: 0, folders: 0 }))
      .toBe('Loaded 1,736 songs in 297 ms: 1,734 in your library, 2 hidden (2 removed)');
    expect(loadNote(6, 5, h)).toBe('Loaded 6 songs in 5 ms: 2 in your library, 4 hidden (1 removed, 1 in switched-off folders, 1 voice notes and recordings, 1 from switched-off services)');
    expect(loadNote(3, 5, { shown: 3, removed: 0, services: 0, recordings: 0, folders: 0 }, true)).toBe('Loaded 3 songs in 5 ms (moved to per-source saving)');
  });
});

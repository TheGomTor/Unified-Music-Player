import { describe, it, expect, beforeAll } from 'vitest';
import { CatalogStore, PlaylistStore, StatsStore, DEMO_CATALOG, summarizeAlbums, summarizeArtists, type CatalogInput } from '@ump/core';
import { openDatabase } from '../src/db';
import { LibraryRepository } from '../src/library/repository';
import { StatsRepository } from '../src/stats';
import type { DB } from '../src/db';
import { scanLibrary } from '../src/library/scanner';
import { fixtureLibrary } from './helpers';

/**
 * The mobile app's in-memory CatalogStore must behave like the server's SQLite/FTS5 index,
 * so the same UI works against either backend.
 */
let repo: LibraryRepository;
let store: CatalogStore;
let db: DB;

beforeAll(async () => {
  db = openDatabase(':memory:');
  repo = new LibraryRepository(db);
  await scanLibrary({ root: fixtureLibrary(), repo });
  const demo: CatalogInput[] = DEMO_CATALOG.map((d) => ({ providerId: 'mock', sourceId: d.sourceId, kind: 'streaming', title: d.title, artist: d.artist, album: d.album, trackNo: d.trackNo, durationSec: d.durationSec, genre: d.genre, year: d.year, artworkRef: d.sourceId }));
  const extra: CatalogInput[] = [
    { providerId: 'subsonic', sourceId: 's1', kind: 'streaming', title: 'Other', artist: 'Coastline Band', album: 'X', durationSec: 1 },
    { providerId: 'subsonic', sourceId: 's2', kind: 'streaming', title: 'Zebra', artist: 'aurora lane', album: 'night drive', discNo: 2, trackNo: 1, durationSec: 1 },
  ];
  repo.upsertMany(demo, repo.nextGeneration('mock'));
  repo.upsertMany(extra, repo.nextGeneration('subsonic'));
  store = new CatalogStore();
  const all = repo.query({ limit: 1000 }).tracks;
  for (const pid of ['local', 'mock', 'subsonic']) {
    store.replaceProvider(pid, all.filter((t) => t.providerId === pid).map(({ id: _id, ...t }) => t));
  }
});

const ids = (p: { tracks: { id: string }[] }) => p.tracks.map((t) => t.id);

describe('CatalogStore ⇔ SQLite repository parity', () => {
  it.each([
    [{}], [{ source: 'local' as const }], [{ source: 'streaming' as const }], [{ providerId: 'mock' }],
    [{ artist: 'AURORA LANE' }], [{ album: 'night drive' }], [{ limit: 3, offset: 2 }], [{ limit: 5, offset: 100 }],
  ])('browse %j returns the same tracks in the same order', (q) => {
    const a = repo.query(q), b = store.query(q);
    expect(b.total).toBe(a.total);
    expect(ids(b)).toEqual(ids(a));
  });

  it.each(['aurora', 'deja', 'cafe str', 'neo ra', 'coastline', 'synthwave', 'zzz', '!!!', '"unbalanced AND (OR NEAR*', 'déjà vu live', 'aurora night'])(
    'search %j returns the same set of tracks', (q) => {
      const a = repo.query({ q, limit: 1000 }), b = store.query({ q, limit: 1000 });
      expect(new Set(ids(b))).toEqual(new Set(ids(a)));
      expect(b.total).toBe(a.total);
    });

  it('ranks title matches first like bm25', () => {
    expect(store.query({ q: 'coastline' }).tracks[0].title).toBe('Coastline');
    expect(store.query({ q: 'neon' }).tracks[0].title).toMatch(/^Neon Rain/);
  });

  it('sorts by plays, rating and recent plays the same way', () => {
    const all = ids(repo.query({ limit: 1000 }));
    let clock = 0;
    const time = () => new Date(Date.UTC(2026, 0, 1, 0, 0, clock)).toISOString();
    const server = new StatsRepository(db, time);
    const phone = new StatsStore();
    // Mixed plays/skips/ratings, with ties so the default order decides.
    const plan: [number, 'play' | 'skip' | number][] = [[3, 'play'], [3, 'play'], [5, 'play'], [5, 4], [1, 'skip'], [7, 'play'], [7, 4], [2, 2], [9, 'play'], [9, 'play']];
    for (const [i, what] of plan) {
      const id = all[i];
      clock++;
      if (typeof what === 'number') { server.setRating(id, what); phone.setRating(id, what); }
      else { server.record(id, what); phone.record(id, what, time()); }
    }
    for (const sort of ['plays', 'rating', 'recent'] as const) {
      for (const q of [{ sort }, { sort, source: 'streaming' as const }, { sort, q: 'aurora' }, { sort, limit: 4, offset: 2 }]) {
        expect(ids(store.query(q, (id) => phone.get(id))), JSON.stringify(q)).toEqual(ids(repo.query(q)));
      }
    }
    expect(phone.many(all)).toEqual(server.many(all));
  });

  it('matches stats', () => {
    expect(store.stats()).toEqual(repo.stats());
  });

  it.each([[{ albumArtist: 'aurora lane' }], [{ albumArtist: 'AURORA LANE', album: 'night drive' }]])('album-artist filter %j matches', (q) => {
    expect(ids(store.query({ ...q, limit: 1000 }))).toEqual(ids(repo.query({ ...q, limit: 1000 })));
    expect(repo.query(q).total).toBeGreaterThan(0);
  });

  it('summarizes the same albums and artists', () => {
    const strip = <T extends { addedAt?: unknown }>(x: T[]) => x.map(({ addedAt: _a, ...r }) => r);
    expect(strip(summarizeAlbums(store.browseTracks()).albums)).toEqual(strip(summarizeAlbums(repo.browseTracks()).albums));
    expect(summarizeArtists(store.browseTracks())).toEqual(summarizeArtists(repo.browseTracks()));
    expect(repo.browseTracks().every((t) => typeof t.addedAt === 'string')).toBe(true);
  });

  it('hides removed songs the same way', () => {
    const hide = ['mock:demo-1-1', 'subsonic:s2', ids(repo.query({ source: 'local', limit: 1 }))[0]];
    repo.removeTracks(hide);
    store.setHidden(hide);
    try {
      for (const q of [{}, { source: 'streaming' as const }, { artist: 'aurora lane' }]) {
        expect(ids(store.query({ ...q, limit: 1000 }))).toEqual(ids(repo.query({ ...q, limit: 1000 })));
      }
      // Search ranking differs slightly from bm25 (see above), so compare search results as sets.
      expect(new Set(ids(store.query({ q: 'aurora', limit: 1000 })))).toEqual(new Set(ids(repo.query({ q: 'aurora', limit: 1000 }))));
      expect(store.stats()).toEqual(repo.stats());
      expect([...store.getMany(hide).keys()]).toEqual([...repo.getTracks(hide).keys()]);
      expect(store.get(hide[0])).toBeNull();
      expect(store.getIncludingHidden(hide[0])).not.toBeNull();
    } finally {
      repo.restoreTracks(null);
      store.setHidden([]);
    }
    expect(store.stats()).toEqual(repo.stats());
  });

  it('never leaks provider-private fields', () => {
    const t = store.query({ providerId: 'mock', limit: 1 }).tracks[0] as unknown as Record<string, unknown>;
    expect(t).not.toHaveProperty('artworkRef');
    expect(t).not.toHaveProperty('uri');
    expect(t.hasArtwork).toBe(true);
  });
});

describe('CatalogStore sync', () => {
  it('keeps addedAt across syncs', () => {
    const s = new CatalogStore();
    const rec = { providerId: 'x', sourceId: '1', kind: 'streaming' as const, title: 'T', artist: 'A', album: 'B', durationSec: 1 };
    s.replaceProvider('x', [rec], '2024-01-01T00:00:00.000Z');
    s.replaceProvider('x', [rec, { ...rec, sourceId: '2' }], '2025-01-01T00:00:00.000Z');
    expect(s.browseTracks().map((t) => [t.sourceId, t.addedAt])).toEqual([['1', '2024-01-01T00:00:00.000Z'], ['2', '2025-01-01T00:00:00.000Z']]);
    expect(s.query().tracks[0]).not.toHaveProperty('addedAt');
  });

  it('reports added/updated/removed and survives JSON round-trips', () => {
    const s = new CatalogStore();
    const mk = (id: string, title = id): CatalogInput => ({ providerId: 'p', sourceId: id, kind: 'local', title, artist: 'a', album: 'b', durationSec: 1 });
    expect(s.replaceProvider('p', [mk('1'), mk('2')])).toEqual({ added: 2, updated: 0, removed: 0, total: 2 });
    expect(s.replaceProvider('p', [mk('2', 'Two'), mk('3')])).toEqual({ added: 1, updated: 1, removed: 1, total: 2 });
    expect(s.query({ q: 'two' }).total).toBe(1);
    const copy = new CatalogStore(JSON.parse(JSON.stringify(s.toJSON())));
    expect(copy.query()).toEqual(s.query());
    expect(() => s.replaceProvider('p', [{ ...mk('x'), providerId: 'q' }])).toThrow();
  });
});

describe('PlaylistStore', () => {
  it('removeTracks takes tracks out of every playlist', () => {
    const lookup = (tids: string[]) => store.getMany(tids);
    const ps = new PlaylistStore(lookup);
    const a = ps.create('A', ['mock:demo-1-1', 'mock:demo-1-2', 'mock:demo-1-1']);
    const b = ps.create('B', ['mock:demo-1-2']);
    expect(ps.removeTracks(['mock:demo-1-1'])).toBe(2);
    expect(ps.get(a.id)!.entries.map((e) => [e.position, e.trackId])).toEqual([[0, 'mock:demo-1-2']]);
    expect(ps.get(b.id)!.entries).toHaveLength(1);
    expect(ps.removeTracks(['nope'])).toBe(0);
  });

  it('behaves like the server playlists (mixed sources, snapshots, validation)', () => {
    const cat = new CatalogStore();
    const t = (pid: string, id: string, kind: 'local' | 'streaming'): CatalogInput => ({ providerId: pid, sourceId: id, kind, title: `T${id}`, artist: 'A', album: 'B', durationSec: 1 });
    cat.replaceProvider('local', [t('local', '1', 'local'), t('local', '2', 'local')]);
    cat.replaceProvider('subsonic', [t('subsonic', '9', 'streaming')]);
    let n = 0;
    const ps = new PlaylistStore((x) => cat.getMany(x), undefined, () => `2026-01-0${++n}`);
    const p = ps.create('  Mix ', ['local:1', 'subsonic:9']);
    expect(p.name).toBe('Mix');
    expect(ps.list()[0]).toMatchObject({ trackCount: 2, localCount: 1, streamingCount: 1 });
    ps.append(p.id, ['local:2']);
    expect(ps.setEntries(p.id, ['local:2', 'local:1', 'subsonic:9'])!.entries.map((e) => e.trackId)).toEqual(['local:2', 'local:1', 'subsonic:9']);
    expect(ps.removeAt(p.id, 0)!.entries.map((e) => e.position)).toEqual([0, 1]);

    cat.replaceProvider('subsonic', []); // source vanished
    const after = ps.get(p.id)!;
    expect(after.entries[1]).toMatchObject({ trackId: 'subsonic:9', track: null, missing: { title: 'T9', artist: 'A' } });
    // reordering keeps the unavailable entry and its snapshot
    expect(ps.setEntries(p.id, ['subsonic:9', 'local:1'])!.entries[0].missing).toEqual({ title: 'T9', artist: 'A' });
    // undo after removing the unavailable entry puts it back with its snapshot
    ps.setEntries(p.id, ['local:1']);
    const back = ps.restoreEntries(p.id, [{ trackId: 'subsonic:9', title: 'T9', artist: 'A' }, { trackId: 'local:1', title: 'old', artist: 'old' }, { trackId: 'bad' } as never])!;
    expect(back.entries.map((e) => [e.trackId, e.track?.title ?? e.missing?.title])).toEqual([['subsonic:9', 'T9'], ['local:1', 'T1']]);

    expect(() => ps.create('')).toThrow(/name/);
    expect(() => ps.append(p.id, ['local:nope'])).toThrow(/unknown/);
    expect(ps.rename(999, 'x')).toBeNull();
    const restored = new PlaylistStore((x) => cat.getMany(x), JSON.parse(JSON.stringify(ps.toJSON())));
    expect(restored.list()).toEqual(ps.list());
    expect(ps.delete(p.id)).toBe(true);
    expect(ps.get(p.id)).toBeNull();
  });
});

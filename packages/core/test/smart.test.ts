import { describe, expect, it } from 'vitest';
import { cleanSmartInput, describeSmart, evaluateSmart, SmartStore, type SmartTrack, type TrackStats } from '../src';

const DAY = 86_400_000;
const NOW = Date.parse('2026-06-01T12:00:00Z');
const ago = (d: number) => new Date(NOW - d * DAY).toISOString();
const t = (id: string, o: Partial<SmartTrack> = {}): SmartTrack => ({
  id: `local:${id}`, providerId: 'local', sourceId: id, kind: 'local', title: id, artist: o.artist ?? 'Artist', album: o.album ?? 'Album',
  durationSec: 200, hasArtwork: false, addedAt: ago(100), ...o,
});
const st = (plays: number, o: Partial<TrackStats> = {}): TrackStats => ({ plays, skips: 0, lastPlayed: plays ? ago(1) : null, rating: 0, ...o });

const tracks = [
  t('a', { genre: 'Rock; Pop', year: 1994, artist: 'Beyoncé' }),
  t('b', { genre: 'Jazz', year: 2001, addedAt: ago(3) }),
  t('c', { genre: 'Classic Rock', year: 1975 }),
  t('d', { genre: null, year: null, addedAt: ago(10) }),
];
const stats: Record<string, TrackStats> = {
  'local:a': st(10, { rating: 5 }),
  'local:b': st(2, { rating: 3, skips: 4 }),
  'local:c': st(5, { lastPlayed: ago(90), rating: 4 }),
};
const of = (id: string) => stats[id];
const ids = (r: SmartTrack[]) => r.map((x) => x.sourceId);
const run = (input: unknown, id = 'x') => ids(evaluateSmart({ ...cleanSmartInput(input), id }, tracks, of, NOW));

describe('smart playlists', () => {
  it('filters by plays, rating and skips and sorts', () => {
    expect(run({ name: 'x', rules: [{ field: 'plays', op: 'atLeast', value: 3 }], sort: 'plays' })).toEqual(['a', 'c']);
    expect(run({ name: 'x', rules: [{ field: 'rating', op: 'atLeast', value: 4 }], sort: 'rating' })).toEqual(['a', 'c']);
    expect(run({ name: 'x', rules: [{ field: 'skips', op: 'atLeast', value: 3 }] })).toEqual(['b']);
    expect(run({ name: 'x', rules: [{ field: 'plays', op: 'atMost', value: 0 }] })).toEqual(['d']);
  });

  it('handles dates: added, played, not played lately, never played', () => {
    expect(run({ name: 'x', rules: [{ field: 'added', op: 'within', value: 30 }], sort: 'added' })).toEqual(['b', 'd']);
    expect(run({ name: 'x', rules: [{ field: 'lastPlayed', op: 'within', value: 7 }] }).sort()).toEqual(['a', 'b']);
    // Not in the last 60 days includes never-played songs; combine with plays ≥ 1 for "not heard lately".
    expect(run({ name: 'x', rules: [{ field: 'lastPlayed', op: 'notWithin', value: 60 }] }).sort()).toEqual(['c', 'd']);
    expect(run({ name: 'x', rules: [{ field: 'plays', op: 'atLeast', value: 1 }, { field: 'lastPlayed', op: 'notWithin', value: 60 }] })).toEqual(['c']);
    expect(run({ name: 'x', rules: [{ field: 'lastPlayed', op: 'never' }] })).toEqual(['d']);
  });

  it('matches genre parts, artist and year, ignoring case and accents', () => {
    expect(run({ name: 'x', rules: [{ field: 'genre', op: 'is', text: 'rock' }] })).toEqual(['a']);
    expect(run({ name: 'x', rules: [{ field: 'genre', op: 'contains', text: 'ROCK' }] }).sort()).toEqual(['a', 'c']);
    expect(run({ name: 'x', rules: [{ field: 'genre', op: 'not', text: 'rock' }] }).sort()).toEqual(['b', 'd']);
    expect(run({ name: 'x', rules: [{ field: 'artist', op: 'contains', text: 'beyonce' }] })).toEqual(['a']);
    expect(run({ name: 'x', rules: [{ field: 'year', op: 'between', value: 1990, value2: 1999 }] })).toEqual(['a']);
    expect(run({ name: 'x', rules: [{ field: 'year', op: 'between', value2: 1980 }] })).toEqual(['c']);
  });

  it('supports any-match, limits and a daily stable shuffle', () => {
    expect(run({ name: 'x', match: 'any', rules: [{ field: 'genre', op: 'is', text: 'jazz' }, { field: 'year', op: 'between', value: 1970, value2: 1979 }] }).sort()).toEqual(['b', 'c']);
    expect(run({ name: 'x', rules: [], sort: 'plays', limit: 2 })).toEqual(['a', 'c']);
    const def = { ...cleanSmartInput({ name: 'x', sort: 'random' }), id: 'r' };
    const one = ids(evaluateSmart(def, tracks, of, NOW));
    expect(ids(evaluateSmart(def, tracks, of, NOW + 1000))).toEqual(one);
    expect(one.slice().sort()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('cleans input and describes rules', () => {
    expect(() => cleanSmartInput({ name: ' ' })).toThrow();
    const c = cleanSmartInput({ name: ' Mix ', rules: [{ field: 'rating', op: 'atLeast', value: 9 }, { field: 'genre', op: 'is', text: '' }, { field: 'nope' }], limit: '25', sort: 'bad' });
    expect(c).toEqual({ name: 'Mix', match: 'all', rules: [{ field: 'rating', op: 'atLeast', value: 5 }], limit: 25, sort: 'default' });
    expect(describeSmart({ match: 'all', rules: [{ field: 'plays', op: 'atLeast', value: 1 }, { field: 'lastPlayed', op: 'notWithin', value: 60 }] }))
      .toBe('Played at least 1 time, Played not in the last 60 days');
    expect(describeSmart({ match: 'any', rules: [] })).toBe('All songs');
  });

  it('seeds the ready-made lists once and keeps deletions', () => {
    const s = new SmartStore();
    expect(s.seed('now')).toBe(true);
    expect(s.list().map((l) => l.name)).toEqual(['Most played', 'Not heard lately', 'Recently added', 'Top rated']);
    s.delete('builtin-topRated');
    const again = new SmartStore(JSON.parse(JSON.stringify(s)));
    expect(again.seed('now')).toBe(false);
    expect(again.list()).toHaveLength(3);
    const c = again.create({ name: 'Mine', rules: [{ field: 'genre', op: 'is', text: 'Jazz' }] }, 'id1', 'now');
    expect(c.id).toBe('id1');
    expect(again.update('id1', { name: 'Jazz', rules: [] }).name).toBe('Jazz');
  });
});

import { describe, it, expect } from 'vitest';
import { StatsStore, listenOutcome, playThreshold, cleanRating, compareStats, cleanTrackSort, EMPTY_STATS } from '../src/stats';

describe('listen rule (Last.fm)', () => {
  it('counts a play after half the song or 4 minutes', () => {
    expect(playThreshold(200)).toBe(100);
    expect(playThreshold(900)).toBe(240);
    expect(listenOutcome(100, 200, true)).toBe('play');
    expect(listenOutcome(240, 900, false)).toBe('play');
  });
  it('a move before the threshold is a skip; stopping or an error counts as nothing', () => {
    expect(listenOutcome(10, 200, true)).toBe('skip');
    expect(listenOutcome(99, 200, true)).toBe('skip');
    expect(listenOutcome(99, 200, false)).toBeNull();
  });
  it('never counts songs of 30 s or less', () => {
    expect(listenOutcome(30, 30, false)).toBeNull();
    expect(listenOutcome(0, 20, true)).toBeNull();
  });
  it('unknown length: 4 minutes', () => {
    expect(listenOutcome(239, null, false)).toBeNull();
    expect(listenOutcome(240, null, false)).toBe('play');
  });
});

describe('StatsStore', () => {
  it('records plays, skips and ratings and round-trips', () => {
    const s = new StatsStore();
    s.record('a', 'play', '2026-01-01T00:00:00.000Z');
    s.record('a', 'play', '2026-01-02T00:00:00.000Z');
    s.record('a', 'skip', '2026-01-03T00:00:00.000Z');
    s.setRating('a', 4.4);
    expect(s.get('a')).toEqual({ plays: 2, skips: 1, lastPlayed: '2026-01-02T00:00:00.000Z', rating: 4 });
    const t = new StatsStore(JSON.parse(JSON.stringify(s.toJSON())));
    expect(t.get('a')).toEqual(s.get('a'));
    expect(t.get('x')).toEqual(EMPTY_STATS);
  });
  it('clearing a rating of an unplayed song drops it', () => {
    const s = new StatsStore();
    s.setRating('a', 5);
    s.setRating('a', 0);
    expect(s.toJSON()).toEqual([]);
    expect(s.many(['a'])).toEqual({});
  });
  it('cleans bad saved data', () => {
    const s = new StatsStore([['a', { plays: -3, skips: 'x', rating: 9 } as never], ['', { plays: 1 } as never]]);
    expect(s.get('a')).toEqual({ plays: 0, skips: 0, lastPlayed: null, rating: 5 });
    expect(s.toJSON().length).toBe(1);
    expect(cleanRating('3')).toBe(3);
    expect(cleanRating(-1)).toBe(0);
  });
  it('forget drops songs', () => {
    const s = new StatsStore();
    s.record('a', 'skip', 'x');
    expect(s.forget(['a', 'b'])).toBe(1);
  });
});

describe('stats sorting', () => {
  const st = (plays: number, rating: number, lastPlayed: string | null) => ({ plays, skips: 0, rating, lastPlayed });
  it('most played, highest rated, recently played', () => {
    const a = st(5, 2, '2026-01-01'), b = st(1, 5, '2026-03-01'), c = st(0, 0, null);
    const by = (k: 'plays' | 'rating' | 'recent') => [['a', a], ['b', b], ['c', c]].sort((x, y) => compareStats(k, x[1] as never, y[1] as never)).map((x) => x[0]);
    expect(by('plays')).toEqual(['a', 'b', 'c']);
    expect(by('rating')).toEqual(['b', 'a', 'c']);
    expect(by('recent')).toEqual(['b', 'a', 'c']);
    expect(compareStats('default', a, b)).toBe(0);
    expect(cleanTrackSort('nope')).toBe('default');
  });
});

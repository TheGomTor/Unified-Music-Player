import { describe, it, expect } from 'vitest';
import {
  createQueue, queueReducer, currentItem, peekNext, playOrder, hasNext, hasPrevious,
  type QueueState, type QueueAction, type Track,
} from '../src';

const t = (n: number, providerId = n % 2 ? 'local' : 'mock'): Track => ({
  id: `${providerId}:${n}`, providerId, sourceId: String(n),
  kind: providerId === 'local' ? 'local' : 'streaming',
  title: `T${n}`, artist: 'A', album: 'B', durationSec: 100, hasArtwork: false,
});
const tracks = (n: number) => Array.from({ length: n }, (_, i) => t(i + 1));
const run = (s: QueueState, ...actions: QueueAction[]) => actions.reduce(queueReducer, s);
const curTitle = (s: QueueState) => currentItem(s)?.track.title ?? null;
const titles = (s: QueueState) => playOrder(s).map((i) => i.track.title);

describe('queue: basics', () => {
  it('starts empty', () => {
    const s = createQueue(1);
    expect(currentItem(s)).toBeNull();
    expect(peekNext(s)).toBeNull();
    expect(hasNext(s)).toBe(false);
    expect(run(s, { type: 'next' })).toEqual(s);
    expect(run(s, { type: 'previous' })).toEqual(s);
  });

  it('set with startIndex mixes local and streaming tracks in one queue', () => {
    const s = run(createQueue(1), { type: 'set', tracks: tracks(4), startIndex: 2 });
    expect(curTitle(s)).toBe('T3');
    expect(new Set(playOrder(s).map((i) => i.track.kind))).toEqual(new Set(['local', 'streaming']));
    expect(peekNext(s)?.track.title).toBe('T4');
  });

  it('clamps out-of-range startIndex', () => {
    expect(curTitle(run(createQueue(1), { type: 'set', tracks: tracks(3), startIndex: 99 }))).toBe('T3');
    expect(curTitle(run(createQueue(1), { type: 'set', tracks: tracks(3), startIndex: -5 }))).toBe('T1');
  });

  it('assigns unique uids even for duplicate tracks', () => {
    const s = run(createQueue(1), { type: 'set', tracks: [t(1), t(1), t(1)] });
    expect(new Set(s.items.map((i) => i.uid)).size).toBe(3);
  });

  it('is immutable', () => {
    const s0 = run(createQueue(1), { type: 'set', tracks: tracks(3) });
    const snapshot = JSON.stringify(s0);
    run(s0, { type: 'next' }, { type: 'setShuffle', shuffle: true }, { type: 'remove', uid: s0.order[0] });
    expect(JSON.stringify(s0)).toBe(snapshot);
  });
});

describe('queue: next / previous / repeat', () => {
  const base = () => run(createQueue(1), { type: 'set', tracks: tracks(3) });

  it('advances and stops at the end with repeat off', () => {
    let s = run(base(), { type: 'next' }, { type: 'next' });
    expect(curTitle(s)).toBe('T3');
    expect(hasNext(s)).toBe(false);
    expect(peekNext(s)).toBeNull();
    const manual = run(s, { type: 'next' });
    expect(manual).toBe(s); // manual next at end is a no-op
    s = run(s, { type: 'next', auto: true });
    expect(s.ended).toBe(true);
    expect(curTitle(s)).toBe('T3');
  });

  it('repeat all wraps both directions', () => {
    let s = run(base(), { type: 'setRepeat', repeat: 'all' }, { type: 'next' }, { type: 'next' });
    expect(peekNext(s)?.track.title).toBe('T1');
    s = run(s, { type: 'next', auto: true });
    expect(curTitle(s)).toBe('T1');
    expect(s.ended).toBe(false);
    s = run(s, { type: 'previous' });
    expect(curTitle(s)).toBe('T3');
    expect(hasPrevious(s)).toBe(true);
  });

  it('repeat one repeats on auto-advance but manual next still advances', () => {
    let s = run(base(), { type: 'setRepeat', repeat: 'one' });
    expect(peekNext(s)?.track.title).toBe('T1');
    s = run(s, { type: 'next', auto: true });
    expect(curTitle(s)).toBe('T1');
    s = run(s, { type: 'next' });
    expect(curTitle(s)).toBe('T2');
  });

  it('previous at start without repeat stays put', () => {
    const s = run(base(), { type: 'previous' });
    expect(curTitle(s)).toBe('T1');
    expect(hasPrevious(s)).toBe(false);
  });

  it('cycleRepeat goes off → all → one → off', () => {
    let s = base();
    const seen = [];
    for (let i = 0; i < 4; i++) { seen.push(s.repeat); s = run(s, { type: 'cycleRepeat' }); }
    expect(seen).toEqual(['off', 'all', 'one', 'off']);
  });

  it('jump selects an item and clears ended', () => {
    let s = run(base(), { type: 'next' }, { type: 'next' }, { type: 'next', auto: true });
    expect(s.ended).toBe(true);
    s = run(s, { type: 'jump', uid: s.order[0] });
    expect(curTitle(s)).toBe('T1');
    expect(s.ended).toBe(false);
    expect(run(s, { type: 'jump', uid: 'nope' })).toBe(s);
  });
});

describe('queue: enqueue / playNext / remove / move', () => {
  it('enqueue on empty queue starts at first item', () => {
    const s = run(createQueue(1), { type: 'enqueue', tracks: tracks(2) });
    expect(curTitle(s)).toBe('T1');
  });

  it('enqueue appends without moving the cursor', () => {
    const s = run(createQueue(1), { type: 'set', tracks: tracks(2) }, { type: 'next' }, { type: 'enqueue', tracks: [t(9)] });
    expect(curTitle(s)).toBe('T2');
    expect(titles(s)).toEqual(['T1', 'T2', 'T9']);
  });

  it('enqueue after the queue ended lets auto-advance continue', () => {
    let s = run(createQueue(1), { type: 'set', tracks: tracks(1) }, { type: 'next', auto: true });
    expect(s.ended).toBe(true);
    s = run(s, { type: 'enqueue', tracks: [t(2)] }, { type: 'next', auto: true });
    expect(curTitle(s)).toBe('T2');
    expect(s.ended).toBe(false);
  });

  it('playNext inserts right after current', () => {
    const s = run(createQueue(1), { type: 'set', tracks: tracks(3) }, { type: 'playNext', tracks: [t(8), t(9)] });
    expect(titles(s)).toEqual(['T1', 'T8', 'T9', 'T2', 'T3']);
    expect(peekNext(s)?.track.title).toBe('T8');
  });

  it('playNext inserts after current in shuffled order too', () => {
    const s = run(createQueue(7), { type: 'set', tracks: tracks(6) }, { type: 'setShuffle', shuffle: true }, { type: 'playNext', tracks: [t(9)] });
    expect(peekNext(s)?.track.title).toBe('T9');
  });

  it('remove before current keeps current playing', () => {
    let s = run(createQueue(1), { type: 'set', tracks: tracks(4), startIndex: 2 });
    s = run(s, { type: 'remove', uid: s.order[0] });
    expect(curTitle(s)).toBe('T3');
    expect(titles(s)).toEqual(['T2', 'T3', 'T4']);
  });

  it('remove current moves to the following item', () => {
    let s = run(createQueue(1), { type: 'set', tracks: tracks(3), startIndex: 1 });
    s = run(s, { type: 'remove', uid: s.order[1] });
    expect(curTitle(s)).toBe('T3');
  });

  it('remove current last item clamps (repeat off) or wraps (repeat all)', () => {
    const s0 = run(createQueue(1), { type: 'set', tracks: tracks(3), startIndex: 2 });
    expect(curTitle(run(s0, { type: 'remove', uid: s0.order[2] }))).toBe('T2');
    const s1 = run(s0, { type: 'setRepeat', repeat: 'all' });
    expect(curTitle(run(s1, { type: 'remove', uid: s1.order[2] }))).toBe('T1');
  });

  it('removing the only item empties the queue', () => {
    const s0 = run(createQueue(1), { type: 'set', tracks: tracks(1) });
    const s = run(s0, { type: 'remove', uid: s0.order[0] });
    expect(s.position).toBe(-1);
    expect(currentItem(s)).toBeNull();
  });

  it('move reorders and keeps the current item', () => {
    let s = run(createQueue(1), { type: 'set', tracks: tracks(4), startIndex: 1 });
    s = run(s, { type: 'move', from: 3, to: 0 });
    expect(titles(s)).toEqual(['T4', 'T1', 'T2', 'T3']);
    expect(curTitle(s)).toBe('T2');
    expect(s.items.map((i) => i.track.title)).toEqual(['T4', 'T1', 'T2', 'T3']);
    s = run(s, { type: 'move', from: 2, to: 3 });
    expect(curTitle(s)).toBe('T2');
    expect(s.position).toBe(3);
    expect(run(s, { type: 'move', from: 0, to: 99 })).toBe(s);
  });

  it('clear empties everything', () => {
    const s = run(createQueue(1), { type: 'set', tracks: tracks(3) }, { type: 'clear' });
    expect(s.items).toEqual([]);
    expect(currentItem(s)).toBeNull();
  });
});

describe('queue: shuffle', () => {
  it('shuffle on keeps the current track first and permutes the rest', () => {
    let s = run(createQueue(42), { type: 'set', tracks: tracks(10), startIndex: 4 });
    s = run(s, { type: 'setShuffle', shuffle: true });
    expect(curTitle(s)).toBe('T5');
    expect(s.position).toBe(0);
    expect([...titles(s)].sort()).toEqual([...tracks(10).map((x) => x.title)].sort());
    expect(titles(s)).not.toEqual(tracks(10).map((x) => x.title));
  });

  it('shuffle is deterministic for a given seed', () => {
    const go = () => titles(run(createQueue(123), { type: 'set', tracks: tracks(10) }, { type: 'setShuffle', shuffle: true }));
    expect(go()).toEqual(go());
  });

  it('shuffle off restores natural order and keeps the current track', () => {
    let s = run(createQueue(42), { type: 'set', tracks: tracks(8) }, { type: 'setShuffle', shuffle: true }, { type: 'next' }, { type: 'next' });
    const playing = curTitle(s);
    s = run(s, { type: 'setShuffle', shuffle: false });
    expect(titles(s)).toEqual(tracks(8).map((x) => x.title));
    expect(curTitle(s)).toBe(playing);
  });

  it('set while shuffled starts on the chosen track', () => {
    const s = run(createQueue(5), { type: 'setShuffle', shuffle: true }, { type: 'set', tracks: tracks(6), startIndex: 3 });
    expect(curTitle(s)).toBe('T4');
  });

  it('enqueue while shuffled never reorders already-played items', () => {
    let s = run(createQueue(9), { type: 'set', tracks: tracks(6) }, { type: 'setShuffle', shuffle: true }, { type: 'next' }, { type: 'next' });
    const played = s.order.slice(0, 3);
    s = run(s, { type: 'enqueue', tracks: [t(20), t(21)] });
    expect(s.order.slice(0, 3)).toEqual(played);
    expect(s.order).toHaveLength(8);
  });

  it('wrapping with shuffle + repeat all reshuffles and avoids an immediate repeat', () => {
    let s = run(createQueue(3), { type: 'set', tracks: tracks(5) }, { type: 'setShuffle', shuffle: true }, { type: 'setRepeat', repeat: 'all' });
    for (let i = 0; i < 4; i++) s = run(s, { type: 'next', auto: true });
    const last = curTitle(s);
    expect(peekNext(s)).toBeNull(); // unknowable before reshuffle -> no preload
    s = run(s, { type: 'next', auto: true });
    expect(s.position).toBe(0);
    expect(curTitle(s)).not.toBe(last);
    expect(s.order).toHaveLength(5);
  });

  it('every track plays exactly once per pass with shuffle on', () => {
    let s = run(createQueue(77), { type: 'set', tracks: tracks(12) }, { type: 'setShuffle', shuffle: true });
    const seen = [curTitle(s)];
    while (hasNext(s)) { s = run(s, { type: 'next', auto: true }); seen.push(curTitle(s)); }
    expect(seen).toHaveLength(12);
    expect(new Set(seen).size).toBe(12);
  });
});

describe('smart shuffle', () => {
  const song = (i: number, artist: string, album = `${artist} LP`) => ({ id: `local:${i}`, providerId: 'local', sourceId: String(i), kind: 'local', title: `S${i}`, artist, album, durationSec: 1, hasArtwork: false } as Track);
  const titles = (s: QueueState) => playOrder(s).map((i) => i.track.title);

  it('gives a new order each time, spreads artists, and puts recently heard songs last', () => {
    // 3 artists × 6 songs: pure chance would often put two of an artist together.
    const tracks = Array.from({ length: 18 }, (_, i) => song(i, ['A', 'B', 'C'][i % 3]));
    for (let seed = 1; seed <= 40; seed++) {
    let s = queueReducer(createQueue(seed), { type: 'setShuffle', shuffle: true });
    const seen = new Set<string>();
    for (let k = 0; k < 8; k++) {
      s = queueReducer(s, { type: 'set', tracks, shuffleStart: true, recent: ['local:0', 'local:1'] });
      const order = playOrder(s).map((i) => i.track);
      seen.add(order.map((t) => t.id).join());
      for (let i = 1; i < order.length - 2; i++) expect(order[i].artist).not.toBe(order[i - 1].artist);
      expect(order.slice(-2).map((t) => t.id).sort()).toEqual(['local:0', 'local:1']);
      expect(s.position).toBe(0);
    }
    expect(seen.size).toBe(8);
    expect(titles(s)).toHaveLength(18);
    }
  });

  it('a tapped song still plays first', () => {
    const tracks = Array.from({ length: 10 }, (_, i) => song(i, `X${i}`));
    let s = queueReducer(createQueue(3), { type: 'setShuffle', shuffle: true });
    s = queueReducer(s, { type: 'set', tracks, startIndex: 4 });
    expect(titles(s)[0]).toBe('S4');
  });
});

import type { Track } from './track';
import { mulberry32, shuffled, spreadShuffle } from './random';

/**
 * Pure, immutable playback-queue state machine.
 *
 * - `items` is the natural (insertion) order.
 * - `order` is the play order as a list of item uids. With shuffle off it always
 *   equals `items.map(i => i.uid)`; with shuffle on it is a permutation that keeps
 *   already-played items before `position`.
 * - `position` indexes into `order` (-1 when the queue is empty).
 *
 * The queue knows nothing about where audio comes from: items are plain `Track`s
 * whose `providerId` tells the playback engine which provider to resolve.
 */
export type RepeatMode = 'off' | 'all' | 'one';

export interface QueueItem {
  /** Unique per queue entry (the same track may be queued twice). */
  uid: string;
  track: Track;
}

export interface QueueState {
  items: QueueItem[];
  order: string[];
  position: number;
  shuffle: boolean;
  repeat: RepeatMode;
  /** True once auto-advance ran off the end with repeat off. */
  ended: boolean;
  /** Seed for the deterministic shuffle RNG; advanced on every shuffle. */
  seed: number;
  /** Monotonic counter for uid generation. */
  nextUid: number;
}

export type QueueAction =
  /** With shuffle on: `shuffleStart` starts on the first song of the new order instead of `startIndex`; `recent` (song ids
   *  heard lately) go towards the end. */
  | { type: 'set'; tracks: Track[]; startIndex?: number; shuffleStart?: boolean; recent?: readonly string[] }
  | { type: 'enqueue'; tracks: Track[] }
  | { type: 'playNext'; tracks: Track[] }
  | { type: 'remove'; uid: string }
  | { type: 'move'; from: number; to: number }
  | { type: 'jump'; uid: string }
  | { type: 'next'; auto?: boolean }
  | { type: 'previous' }
  | { type: 'setShuffle'; shuffle: boolean; recent?: readonly string[] }
  | { type: 'setRepeat'; repeat: RepeatMode }
  | { type: 'cycleRepeat' }
  | { type: 'clear' };

export function createQueue(seed = Date.now()): QueueState {
  return { items: [], order: [], position: -1, shuffle: false, repeat: 'off', ended: false, seed: seed >>> 0, nextUid: 1 };
}

// ---------- selectors ----------

export function currentItem(s: QueueState): QueueItem | null {
  if (s.position < 0 || s.position >= s.order.length) return null;
  const uid = s.order[s.position];
  return s.items.find((i) => i.uid === uid) ?? null;
}

/** Items in play order (what the UI shows as the queue). */
export function playOrder(s: QueueState): QueueItem[] {
  const byUid = new Map(s.items.map((i) => [i.uid, i]));
  return s.order.map((u) => byUid.get(u)!).filter(Boolean);
}

/** The position auto-advance would move to, or null if playback would stop. */
function nextPosition(s: QueueState, auto: boolean): number | null {
  if (s.order.length === 0) return null;
  if (auto && s.repeat === 'one') return s.position;
  if (s.position + 1 < s.order.length) return s.position + 1;
  return s.repeat === 'off' ? null : 0;
}

/** The item that will play after the current one finishes (used for gapless preload). */
export function peekNext(s: QueueState): QueueItem | null {
  const p = nextPosition(s, true);
  if (p === null) return null;
  // Wrapping with shuffle on reshuffles, so the next item is not knowable in advance.
  if (s.shuffle && s.repeat === 'all' && p === 0 && s.position === s.order.length - 1 && s.order.length > 1) return null;
  const uid = s.order[p];
  return s.items.find((i) => i.uid === uid) ?? null;
}

export function hasNext(s: QueueState): boolean {
  return nextPosition(s, false) !== null;
}

export function hasPrevious(s: QueueState): boolean {
  return s.order.length > 0 && (s.position > 0 || s.repeat === 'all');
}

// ---------- helpers ----------

function makeItems(s: QueueState, tracks: Track[]): { items: QueueItem[]; nextUid: number } {
  let n = s.nextUid;
  const items = tracks.map((track) => ({ uid: `q${n++}`, track }));
  return { items, nextUid: n };
}

function rng(s: QueueState): { rand: () => number; seed: number } {
  const rand = mulberry32(s.seed);
  const seed = Math.floor(rand() * 2 ** 32) >>> 0;
  return { rand, seed };
}

const fold = (v: string | null | undefined) => (v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
const spreadKeys = (i: QueueItem) => {
  const artist = fold(i.track.albumArtist || i.track.artist);
  return { artist, album: `${artist}\u0000${fold(i.track.album)}` };
};

/**
 * Smart shuffle: `pinnedUid` (if any) first, then the rest in a random order spread by artist and album, with songs heard
 * lately (`recent`) after the others.
 */
function shuffleOrder(items: QueueItem[], pinnedUid: string | null, rand: () => number, recent: readonly string[] = []): string[] {
  const heard = new Set(recent);
  const rest = items.filter((i) => i.uid !== pinnedUid);
  const fresh = rest.filter((i) => !heard.has(i.track.id));
  const later = rest.filter((i) => heard.has(i.track.id));
  const sh = [...spreadShuffle(fresh, rand, spreadKeys), ...spreadShuffle(later, rand, spreadKeys)].map((i) => i.uid);
  return pinnedUid ? [pinnedUid, ...sh] : sh;
}

// ---------- reducer ----------

export function queueReducer(s: QueueState, a: QueueAction): QueueState {
  switch (a.type) {
    case 'set': {
      if (a.tracks.length === 0) return { ...s, items: [], order: [], position: -1, ended: false };
      const { items, nextUid } = makeItems(s, a.tracks);
      const start = Math.min(Math.max(a.startIndex ?? 0, 0), items.length - 1);
      const uids = items.map((i) => i.uid);
      if (!s.shuffle) return { ...s, items, order: uids, position: start, ended: false, nextUid };
      const { rand, seed } = rng(s);
      return { ...s, items, order: shuffleOrder(items, a.shuffleStart ? null : uids[start], rand, a.recent), position: 0, ended: false, nextUid, seed };
    }

    case 'enqueue': {
      if (a.tracks.length === 0) return s;
      const { items: added, nextUid } = makeItems(s, a.tracks);
      const items = [...s.items, ...added];
      const addedUids = added.map((i) => i.uid);
      const wasEmpty = s.order.length === 0;
      if (!s.shuffle) {
        return { ...s, items, order: items.map((i) => i.uid), position: wasEmpty ? 0 : s.position, nextUid, ended: wasEmpty ? false : s.ended };
      }
      // Shuffle on: scatter new items randomly among the not-yet-played part.
      const { rand, seed } = rng(s);
      const played = s.order.slice(0, s.position + 1);
      const upcoming = shuffled([...s.order.slice(s.position + 1), ...addedUids], rand);
      return { ...s, items, order: [...played, ...upcoming], position: wasEmpty ? 0 : s.position, nextUid, seed, ended: wasEmpty ? false : s.ended };
    }

    case 'playNext': {
      if (a.tracks.length === 0) return s;
      if (s.order.length === 0) return queueReducer(s, { type: 'enqueue', tracks: a.tracks });
      const { items: added, nextUid } = makeItems(s, a.tracks);
      const cur = currentItem(s)!;
      const ci = s.items.findIndex((i) => i.uid === cur.uid);
      const items = [...s.items.slice(0, ci + 1), ...added, ...s.items.slice(ci + 1)];
      const addedUids = added.map((i) => i.uid);
      const order = s.shuffle
        ? [...s.order.slice(0, s.position + 1), ...addedUids, ...s.order.slice(s.position + 1)]
        : items.map((i) => i.uid);
      return { ...s, items, order, nextUid, ended: false };
    }

    case 'remove': {
      const idx = s.order.indexOf(a.uid);
      if (idx < 0) return s;
      const items = s.items.filter((i) => i.uid !== a.uid);
      const order = s.order.filter((u) => u !== a.uid);
      if (order.length === 0) return { ...s, items, order, position: -1, ended: false };
      let position = s.position;
      if (idx < s.position) position -= 1;
      else if (idx === s.position && position >= order.length) {
        // Removed the last-in-order current item: wrap or clamp.
        position = s.repeat === 'all' ? 0 : order.length - 1;
      }
      return { ...s, items, order, position };
    }

    case 'move': {
      const n = s.order.length;
      if (a.from === a.to || a.from < 0 || a.to < 0 || a.from >= n || a.to >= n) return s;
      const curUid = s.order[s.position];
      const order = s.order.slice();
      const [moved] = order.splice(a.from, 1);
      order.splice(a.to, 0, moved);
      const position = order.indexOf(curUid);
      if (s.shuffle) return { ...s, order, position };
      const byUid = new Map(s.items.map((i) => [i.uid, i]));
      return { ...s, order, position, items: order.map((u) => byUid.get(u)!) };
    }

    case 'jump': {
      const p = s.order.indexOf(a.uid);
      if (p < 0) return s;
      return { ...s, position: p, ended: false };
    }

    case 'next': {
      if (s.order.length === 0) return s;
      const auto = a.auto ?? false;
      const p = nextPosition(s, auto);
      if (p === null) {
        // End of queue. Auto-advance marks ended; a manual "next" is a no-op.
        return auto ? { ...s, ended: true } : s;
      }
      // Wrapping around with shuffle on draws a fresh permutation (Spotify-like).
      if (s.shuffle && p === 0 && s.position === s.order.length - 1 && s.order.length > 1) {
        const { rand, seed } = rng(s);
        const last = s.order[s.position];
        const byUid = new Map(s.items.map((i) => [i.uid, i]));
        let order = shuffleOrder(s.order.map((u) => byUid.get(u)!).filter(Boolean), null, rand);
        // Avoid replaying the same track back-to-back.
        if (order[0] === last) order = [...order.slice(1), last];
        return { ...s, order, position: 0, seed, ended: false };
      }
      return { ...s, position: p, ended: false };
    }

    case 'previous': {
      if (s.order.length === 0) return s;
      if (s.position > 0) return { ...s, position: s.position - 1, ended: false };
      if (s.repeat === 'all') return { ...s, position: s.order.length - 1, ended: false };
      return { ...s, ended: false };
    }

    case 'setShuffle': {
      if (a.shuffle === s.shuffle) return s;
      const cur = currentItem(s);
      if (a.shuffle) {
        const { rand, seed } = rng(s);
        const order = shuffleOrder(s.items, cur?.uid ?? null, rand, a.recent);
        return { ...s, shuffle: true, order, position: cur ? 0 : -1, seed };
      }
      const order = s.items.map((i) => i.uid);
      return { ...s, shuffle: false, order, position: cur ? order.indexOf(cur.uid) : -1 };
    }

    case 'setRepeat':
      return { ...s, repeat: a.repeat };

    case 'cycleRepeat': {
      const next: Record<RepeatMode, RepeatMode> = { off: 'all', all: 'one', one: 'off' };
      return { ...s, repeat: next[s.repeat] };
    }

    case 'clear':
      return { ...s, items: [], order: [], position: -1, ended: false };
  }
}

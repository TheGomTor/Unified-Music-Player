/** Small deterministic PRNG (mulberry32) so shuffle is reproducible and testable. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher–Yates shuffle returning a new array. */
export function shuffled<T>(arr: readonly T[], rand: () => number): T[] {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * A random order that spreads songs out: after a song, the next one is the first of the next few (random) candidates by
 * another artist, else from another album, so pure chance doesn't clump an artist or album together. When one artist has
 * half or more of the songs left, one of theirs comes next where it can, so they don't all bunch up at the end.
 */
export function spreadShuffle<T>(arr: readonly T[], rand: () => number, keys: (t: T) => { artist: string; album: string }): T[] {
  const pool = shuffled(arr, rand);
  const left = new Map<string, number>();
  for (const t of pool) { const a = keys(t).artist; left.set(a, (left.get(a) ?? 0) + 1); }
  const out: T[] = [];
  const WINDOW = 40;
  while (pool.length) {
    let pick = 0;
    const last = out[out.length - 1];
    if (last) {
      const lk = keys(last);
      let top = '', topN = 0;
      for (const [a, n] of left) if (n > topN && a !== lk.artist) { top = a; topN = n; }
      const forced = topN * 2 >= pool.length;
      const lim = forced ? pool.length : Math.min(pool.length, WINDOW);
      let other = -1;
      pick = -1;
      for (let i = 0; i < lim; i++) {
        const k = keys(pool[i]);
        if (k.artist !== lk.artist && (!forced || k.artist === top)) { pick = i; break; }
        if (other < 0 && k.album !== lk.album) other = i;
      }
      if (pick < 0) pick = Math.max(other, 0);
    }
    const [t] = pool.splice(pick, 1);
    const a = keys(t).artist;
    left.set(a, (left.get(a) ?? 1) - 1);
    out.push(t);
  }
  return out;
}

import { describe, expect, it } from 'vitest';
import { pickRadio, similarity, oftenSkipped, type Track, type TrackStats } from '../src';

let n = 0;
const tr = (artist: string, genre: string | null, year: number | null = null, id = `local:${++n}`): Track =>
  ({ id, providerId: 'local', sourceId: id.slice(6), kind: 'local', title: `Song ${id}`, artist, album: `${artist} album`,
    genre, year, durationSec: 200, hasArtwork: false }) as Track;

describe('endless radio', () => {
  const seed = tr('ABBA', 'Pop', 1976);
  const sameArtist = [tr('ABBA', 'Pop', 1977), tr('abba', 'Disco', 1979), tr('ÅBBA', null)];
  const sameGenre = [tr('Blondie', 'Pop', 1978), tr('Madonna', 'pop; dance', 1984)];
  const other = [tr('Metallica', 'Metal', 1986), tr('Slayer', 'Metal', 1990)];
  const all = [seed, ...sameArtist, ...sameGenre, ...other];
  const none = () => undefined;

  it('scores the same artist above the same genre above anything else', () => {
    expect(similarity(sameArtist[0], [seed])).toBeGreaterThan(similarity(sameGenre[0], [seed]));
    expect(similarity(sameGenre[0], [seed])).toBeGreaterThan(similarity(other[0], [seed]));
    expect(similarity(other[0], [seed])).toBe(0);
  });

  it('picks similar songs first and never repeats the queue', () => {
    for (let s = 1; s <= 20; s++) {
      const out = pickRadio({ seeds: [seed], candidates: all, exclude: new Set([seed.id]), stats: none, liked: new Set(), count: 5, seed: s });
      expect(out).toHaveLength(5);
      expect(out.map((t) => t.id)).not.toContain(seed.id);
      expect(new Set(out.map((t) => t.id)).size).toBe(5);
      // The five similar songs come before any metal.
      expect(out.every((t) => t.genre !== 'Metal')).toBe(true);
    }
  });

  it('leaves out songs the user usually skips and prefers favourites', () => {
    const skipped = sameArtist[0];
    const stats = (id: string): TrackStats | undefined =>
      id === skipped.id ? { plays: 1, skips: 4, lastPlayed: null, rating: 0 } : undefined;
    expect(oftenSkipped(stats(skipped.id))).toBe(true);
    const fav = other[0];
    const counts = new Map<string, number>();
    for (let s = 1; s <= 200; s++) {
      const out = pickRadio({ seeds: [tr('Nobody', null)], candidates: other, exclude: new Set(), stats: (id) => id === fav.id ? { plays: 30, skips: 0, lastPlayed: null, rating: 5 } : undefined, liked: new Set([fav.id]), count: 1, seed: s });
      counts.set(out[0].id, (counts.get(out[0].id) ?? 0) + 1);
    }
    expect(counts.get(fav.id)!).toBeGreaterThan(150);
    const out = pickRadio({ seeds: [seed], candidates: all, exclude: new Set([seed.id]), stats, liked: new Set(), count: 20, seed: 3 });
    expect(out.map((t) => t.id)).not.toContain(skipped.id);
    expect(out).toHaveLength(all.length - 2); // everything else, once
  });

  it('keeps a batch from being all one artist when there is a choice', () => {
    const many = Array.from({ length: 10 }, () => tr('ABBA', 'Pop'));
    const out = pickRadio({ seeds: [seed], candidates: [...many, ...sameGenre, ...other], exclude: new Set(), stats: none, liked: new Set(), count: 6, seed: 9 });
    expect(out.filter((t) => t.artist === 'ABBA')).toHaveLength(3);
  });
});

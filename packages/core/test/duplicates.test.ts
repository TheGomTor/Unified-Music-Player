import { describe, it, expect } from 'vitest';
import { cleanMerges, combineStats, duplicateKey, findDuplicates, mergePlaylistIds, type Track, type TrackStats } from '../src/index';

let n = 0;
const tr = (title: string, o: Partial<Track> = {}): Track => ({ id: `local:${++n}`, providerId: 'local', sourceId: String(n), kind: 'local', title, artist: 'Queen', album: 'X', durationSec: 200, hasArtwork: false, format: 'mp3', ...o });

describe('duplicate finder', () => {
  it('matches title and artist ignoring case, accents and upload extras', () => {
    const k = duplicateKey({ title: 'Bohemian Rhapsody', artist: 'Queen' });
    expect(duplicateKey({ title: 'bohemian rhapsody (Remastered 2011)', artist: 'QUEEN' })).toBe(k);
    expect(duplicateKey({ title: 'Bohemian Rhapsody - Remastered 2011', artist: 'Queen' })).toBe(k);
    expect(duplicateKey({ title: 'Queen - Bohemian Rhapsody (Official Video)', artist: 'Queen Official' })).toBe(k);
    expect(duplicateKey({ title: 'Bohemian Rhapsody (Live)', artist: 'Queen' })).not.toBe(k);
    expect(duplicateKey({ title: 'Deja Vu', artist: 'Beyonce feat. Jay-Z' })).toBe(duplicateKey({ title: 'Déjà Vu', artist: 'Beyoncé' }));
    expect(duplicateKey({ title: 'Song', artist: 'Simon & Garfunkel' })).toBe(duplicateKey({ title: 'Song', artist: 'Simon and Garfunkel' }));
  });

  it('groups copies within a few seconds and suggests the best one to keep', () => {
    const mp3 = tr('Song'); const flac = tr('Song', { format: 'flac', durationSec: 201 });
    const spotify = tr('Song', { id: 'spotify:a', providerId: 'spotify', kind: 'streaming', format: null, durationSec: 199 });
    const longer = tr('Song', { durationSec: 260 }); // another version (e.g. extended)
    const other = tr('Other');
    const groups = findDuplicates([spotify, mp3, flac, longer, other]);
    expect(groups).toHaveLength(1);
    expect(groups[0].keep).toBe(flac.id);
    expect(groups[0].tracks.map((t) => t.id)).toEqual([flac.id, mp3.id, 'spotify:a']);
  });

  it('prefers the most played copy when the files are alike, and sees two long versions apart', () => {
    const a = tr('Tune'); const b = tr('Tune');
    const stats = (id: string): TrackStats | undefined => (id === b.id ? { plays: 5, skips: 0, lastPlayed: null, rating: 0 } : undefined);
    expect(findDuplicates([a, b], stats)[0].keep).toBe(b.id);
    const c = tr('Long', { durationSec: 300 }); const d = tr('Long', { durationSec: 302 }); const e = tr('Long', { durationSec: 400 }); const f = tr('Long', { durationSec: 401 });
    expect(findDuplicates([c, d, e, f]).map((g) => g.tracks.length)).toEqual([2, 2]);
  });

  it('adds play counts up and moves playlist places to the kept copy', () => {
    expect(combineStats({ plays: 2, skips: 1, lastPlayed: '2026-01-01', rating: 0 }, [{ plays: 3, skips: 0, lastPlayed: '2026-05-01', rating: 4 }, undefined]))
      .toEqual({ plays: 5, skips: 1, lastPlayed: '2026-05-01', rating: 4 });
    expect(combineStats({ plays: 0, skips: 0, lastPlayed: null, rating: 2 }, [{ plays: 0, skips: 0, lastPlayed: null, rating: 5 }]).rating).toBe(2);
    const map = new Map([['b', 'k'], ['c', 'k']]);
    expect(mergePlaylistIds(['a', 'b', 'x', 'c'], map)).toEqual(['a', 'k', 'x']);
    expect(mergePlaylistIds(['k', 'b'], map)).toEqual(['k']);
    expect(mergePlaylistIds(['a'], map)).toBeNull();
  });

  it('cleans merge requests', () => {
    expect(cleanMerges([{ keep: 'a', remove: ['b', 'a', 'b'] }, { keep: 'b', remove: ['c'] }, { keep: 'd', remove: [] }, 'x', { keep: 'e', remove: ['f'] }]))
      .toEqual([{ keep: 'a', remove: ['b'] }, { keep: 'e', remove: ['f'] }]);
  });
});

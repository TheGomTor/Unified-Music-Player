import { describe, it, expect } from 'vitest';
import type { Track } from '@ump/core';
import { carLibrary, carNowPlaying, carPlayable, resolveCarMedia, type CarLists } from '../src/player/car';

const tr = (id: string, providerId = 'local'): Track => ({
  id: `${providerId}:${id}`, providerId, sourceId: id, title: `T ${id}`, artist: `A ${id}`, album: 'Al', durationSec: 100,
} as Track);

const lists: CarLists = {
  recent: [tr('1'), tr('2')],
  liked: [tr('3')],
  playlists: [{ key: 'pl:7', name: 'Mix', tracks: [tr('4'), tr('5'), tr('6')] }],
};

describe('Android Auto lists', () => {
  it('leaves YouTube songs and missing songs out, up to the cap', () => {
    const out = carPlayable([tr('1'), null, tr('Y', 'youtube'), tr('2'), tr('3')], 2);
    expect(out.map((t) => t.id)).toEqual(['local:1', 'local:2']);
  });

  it('sends only id, title and artist to the car', () => {
    const lib = carLibrary(lists);
    expect(lib.recent[0]).toEqual({ id: 'local:1', title: 'T 1', artist: 'A 1' });
    expect(lib.playlists[0]).toEqual({ key: 'pl:7', name: 'Mix', songs: [
      { id: 'local:4', title: 'T 4', artist: 'A 4' }, { id: 'local:5', title: 'T 5', artist: 'A 5' }, { id: 'local:6', title: 'T 6', artist: 'A 6' },
    ] });
  });

  it('plays the tapped song from its list', () => {
    expect(resolveCarMedia('pl:7|1|local:5', lists)).toMatchObject({ index: 1, shuffle: false });
    expect(resolveCarMedia('recent|0|local:1', lists)!.tracks).toBe(lists.recent);
    expect(resolveCarMedia('liked|0|local:3', lists)!.tracks).toBe(lists.liked);
  });

  it('finds the song by id when the list moved on', () => {
    expect(resolveCarMedia('pl:7|0|local:6', lists)).toMatchObject({ index: 2 });
    expect(resolveCarMedia('pl:7|0|local:99', lists)).toBeNull();
    expect(resolveCarMedia('pl:8|0|local:4', lists)).toBeNull();
    expect(resolveCarMedia('nonsense', lists)).toBeNull();
  });

  it('shuffles a list', () => {
    const r = resolveCarMedia('pl:7|shuffle', lists)!;
    expect(r.shuffle).toBe(true);
    expect(r.index).toBeGreaterThanOrEqual(0);
    expect(r.index).toBeLessThan(3);
  });

  it('describes what plays for the car screen', () => {
    const np = carNowPlaying({ current: tr('1'), canNext: true, engine: { status: 'playing', currentTime: 12.4, duration: 100 } as never });
    expect(np).toEqual({ hasTrack: true, title: 'T 1', artist: 'A 1', album: 'Al', duration: 100000, position: 12400, playing: true, canNext: true });
    expect(carNowPlaying({ current: null, canNext: false, engine: { status: 'idle', currentTime: 0, duration: null } as never }).hasTrack).toBe(false);
  });
});

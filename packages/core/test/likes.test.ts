import { describe, it, expect } from 'vitest';
import { LikesStore } from '../src/likes';

const t = (id: string, album = 'A') => ({ id, title: `T ${id}`, artist: 'Ar', album });

describe('LikesStore', () => {
  it('likes and unlikes songs, newest first, ignoring repeats', () => {
    const s = new LikesStore();
    expect(s.setTracks([t('a:1')], true, '2026-01-01')).toBe(1);
    expect(s.setTracks([t('a:1'), t('b:2')], true, '2026-01-02')).toBe(1);
    expect(s.toJSON().tracks.map((x) => x.trackId)).toEqual(['b:2', 'a:1']);
    expect(s.toJSON().tracks[1]).toEqual({ trackId: 'a:1', title: 'T a:1', artist: 'Ar', album: 'A', likedAt: '2026-01-01' });
    expect(s.setTracks([t('a:1')], false)).toBe(1);
    expect(s.hasTrack('a:1')).toBe(false);
    expect(s.forget(['b:2', 'x'])).toBe(1);
    expect(s.toJSON().tracks).toEqual([]);
  });

  it('unlikes several albums and restores them exactly', () => {
    const s = new LikesStore();
    s.setAlbum('One', 'X', true, '2026-01-01');
    s.setAlbum('Two', 'X', true, '2026-01-02');
    const before = s.toJSON().albums;
    expect(s.removeAlbums(before.map((a) => a.key))).toBe(2);
    expect(s.restoreAlbums([...before, { key: 'k', album: '', artist: 'X', likedAt: '2026-01-01' }])).toBe(2);
    expect(s.toJSON().albums).toEqual(before);
  });

  it('restores unliked songs exactly, ignoring bad entries and ones still liked', () => {
    const s = new LikesStore();
    s.setTracks([t('a:1')], true, '2026-01-01');
    s.setTracks([t('b:2')], true, '2026-01-03');
    const before = s.toJSON().tracks;
    s.setTracks([t('a:1'), t('b:2')], false);
    s.setTracks([t('c:3')], true, '2026-01-02');
    expect(s.restoreTracks([...before, { trackId: 'nocolon', title: '', artist: '', album: '', likedAt: '2026-01-01' }, { ...before[0], likedAt: 'never' } as never])).toBe(2);
    expect(s.toJSON().tracks.map((x) => x.trackId)).toEqual(['b:2', 'c:3', 'a:1']);
    expect(s.toJSON().tracks[2]).toEqual(before[1]);
    expect(s.restoreTracks(before)).toBe(0);
  });

  it('keys albums case- and accent-insensitively and round-trips through JSON', () => {
    const s = new LikesStore();
    s.setAlbum('Café', 'Björk', true, '2026-01-01');
    expect(s.hasAlbum('cafe', 'BJORK')).toBe(true);
    s.setAlbum('CAFE', 'bjork', true, '2026-02-01'); // already liked: keeps the first like
    const copy = new LikesStore(JSON.parse(JSON.stringify(s.toJSON())));
    expect(copy.toJSON().albums).toEqual([{ key: LikesStore.albumKey('Café', 'Björk'), album: 'Café', artist: 'Björk', likedAt: '2026-01-01' }]);
    copy.setAlbum('cafe', 'bjork', false);
    expect(copy.toJSON().albums).toEqual([]);
    expect(new LikesStore(null).toJSON()).toEqual({ tracks: [], albums: [] });
  });
});

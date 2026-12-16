import { describe, expect, it } from 'vitest';
import { makeBackup, phoneIdMapper, MISSING_PHONE_PREFIX, mergeStats, mergeUiSettings, parseBackup, playlistsToAdd, smartToAdd, describeBackupResult, EMPTY_RESULT, cleanSmartInput, type BackupData, type SmartPlaylist, type TrackStats } from '../src';

const data: BackupData = {
  playlists: [{ name: 'Mix', entries: [{ trackId: 'local:1', title: 'A', artist: 'X' }] }],
  likes: { tracks: [], albums: [] }, removed: [], stats: [], smart: [], savedTracks: [], backendSettings: {},
};

describe('backup files', () => {
  it('round-trips and refuses other files', () => {
    const f = makeBackup(data, { 'ump.sound.v1': '{}', 'other.key': 'x' } as Record<string, string>, '2026-12-14T10:00:00Z', 'Tunebridge 1.2');
    const back = parseBackup(JSON.stringify(f));
    expect(back.data.playlists).toEqual(data.playlists);
    expect(back.ui).toEqual({ 'ump.sound.v1': '{}' });
    expect(() => parseBackup('nope')).toThrow(/isn't a Tunebridge backup/);
    expect(() => parseBackup(JSON.stringify({ format: 'x' }))).toThrow(/isn't a Tunebridge backup/);
    expect(() => parseBackup(JSON.stringify({ ...f, version: 99 }))).toThrow(/newer version/);
  });

  it('merges stats: higher counts, later play, keeps this rating', () => {
    const here: Record<string, TrackStats> = { 'a:1': { plays: 5, skips: 1, lastPlayed: '2026-01-01', rating: 4 } };
    const out = mergeStats((id) => here[id], [
      ['a:1', { plays: 3, skips: 2, lastPlayed: '2026-02-01', rating: 2 }],
      ['a:2', { plays: 1, skips: 0, lastPlayed: null, rating: 5 }],
      ['a:3', { plays: 0, skips: 0, lastPlayed: null, rating: 0 }],
    ]);
    expect(out).toEqual([
      ['a:1', { plays: 5, skips: 2, lastPlayed: '2026-02-01', rating: 4 }],
      ['a:2', { plays: 1, skips: 0, lastPlayed: null, rating: 5 }],
    ]);
    expect(mergeStats((id) => here[id], [['a:1', { plays: 1, skips: 0, lastPlayed: null, rating: 0 }]])).toEqual([]);
  });

  it('skips playlists already here and adds the rest', () => {
    const incoming = [
      { name: 'Mix', entries: [{ trackId: 'local:1', title: null, artist: null }] },
      { name: 'Mix', entries: [{ trackId: 'local:2', title: null, artist: null }] },
      { name: 'Imported', source: { service: 'spotify' as const, remoteId: 'p1' }, entries: [] },
    ];
    const added = playlistsToAdd([{ name: 'mix', trackIds: ['local:1'] }, { name: 'Other', source: { service: 'spotify', remoteId: 'p1' }, trackIds: [] }], incoming);
    expect(added.map((p) => p.entries.map((e) => e.trackId))).toEqual([['local:2']]);
  });

  it('adds only new smart playlists', () => {
    const s = (id: string, name: string): SmartPlaylist => ({ ...cleanSmartInput({ name, rules: [{ field: 'plays', op: 'atLeast', value: 1 }] }), id, createdAt: '' });
    expect(smartToAdd([s('builtin-mostPlayed', 'Most played'), s('x', 'Mine')], [s('builtin-mostPlayed', 'Most played'), s('y', 'mine'), s('z', 'New')]).map((x) => x.id)).toEqual(['z']);
  });

  it('takes settings this device lacks and combines EQ presets', () => {
    const here: Record<string, string> = { 'ump.sound.v1': JSON.stringify({ customPresets: [{ id: 'c1', name: 'Car', gains: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1] }] }), 'ump.songSort.v1': 'plays' };
    const out = mergeUiSettings((k) => here[k] ?? null, {
      'ump.sound.v1': JSON.stringify({ customPresets: [{ id: 'c2', name: 'car', gains: [] }, { id: 'c3', name: 'Gym', gains: [2, 2, 2, 2, 2, 2, 2, 2, 2, 2] }] }),
      'ump.songSort.v1': 'rating',
      'ump.streamingOn.v1': '{"youtube":false}',
    });
    expect(Object.keys(out).sort()).toEqual(['ump.sound.v1', 'ump.streamingOn.v1']);
    expect(JSON.parse(out['ump.sound.v1']).customPresets.map((p: { name: string }) => p.name)).toEqual(['Car', 'Gym']);
  });

  it('describes what a restore added', () => {
    expect(describeBackupResult({ ...EMPTY_RESULT, playlists: 2, likedSongs: 1 })).toBe('2 playlists, 1 liked song');
    expect(describeBackupResult(EMPTY_RESULT)).toMatch(/nothing new/);
  });
});

describe('phone songs in a backup from another phone', () => {
  const data = {
    removed: [{ id: 'local:9', providerId: 'local', kind: 'local' as const, title: 'Gone', artist: 'X', album: '', removedAt: '' }],
    likes: { tracks: [{ trackId: 'local:1', title: 'Déjà  Vu', artist: 'Café', album: '', likedAt: '' }], albums: [] },
    playlists: [{ name: 'p', entries: [{ trackId: 'local:2', title: 'Other', artist: 'Y' }] }],
  };
  const songs = [{ id: 'local:1', title: 'Someone else', artist: 'Z' }, { id: 'local:5', title: 'deja vu', artist: 'CAFE' }, { id: 'local:2', title: 'Other', artist: 'Y' }];
  const map = phoneIdMapper(data, { get: (id) => songs.find((s) => s.id === id) ?? null, phoneSongs: () => songs });
  it('keeps the id only when the title and artist match, else finds the song by them', () => {
    expect(map('local:2')).toBe('local:2');
    expect(map('local:1')).toBe('local:5'); // number 1 is another song here
    expect(map('local:9')).toBeNull(); // not on this phone
    expect(map('local:7')).toBeNull(); // nothing known about it
    expect(map('youtube:abc')).toBe('youtube:abc');
    expect(map(`${MISSING_PHONE_PREFIX}3`)).toBe(`${MISSING_PHONE_PREFIX}3`);
  });
});

import { describe, it, expect } from 'vitest';
import type { Track } from '@ump/core';
import { DeviceBackend, type DeviceDeps } from '../src/backend/device';
import { MemoryKV } from '../src/backend/kv';
import { PlaybackEngine } from '../src/player/engine';
import { PlayerController } from '../src/player/controller';
import { FakeAudio } from './fake-audio';

const song = (providerId: string, id: string, album = 'Album'): Track => ({
  id: `${providerId}:${id}`, providerId, sourceId: id, kind: 'streaming',
  title: `${providerId} ${id}`, artist: 'Band', album, durationSec: 100, hasArtwork: false,
});
const flush = () => new Promise((r) => setTimeout(r, 0));

function backend() {
  const deps: DeviceDeps = {
    demo: true,
    kv: new MemoryKV(), mediaLibrary: null,
    secrets: { get: async () => null, set: async () => {}, remove: async () => {} },
    localMediaUrl: (id) => id, localArtworkUrl: (id) => id, objectUrl: () => 'blob:x',
  };
  return new DeviceBackend(deps);
}

describe('switching a streaming service off', () => {
  it('hides its songs, albums, likes and playlists, and brings them all back when switched on', async () => {
    const b = backend();
    await b.saveTracks([song('spotify', 's1'), song('spotify', 's2', 'Sp Album'), song('youtube', 'y1')]);
    await b.setTracksLiked(['spotify:s1', 'youtube:y1'], true);
    const mixed = await b.createPlaylist('Mixed', ['youtube:y1', 'spotify:s1', 'youtube:y1']);
    const onlySpotify = await b.createPlaylist('Only Spotify', ['spotify:s2']);
    const empty = await b.createPlaylist('Empty');

    b.setHiddenProviders(['spotify']);
    await flush();
    expect((await b.tracks({})).tracks.map((t) => t.id)).toEqual(['youtube:y1']);
    expect((await b.tracks({ q: 'spotify' })).tracks).toEqual([]);
    expect((await b.albums({})).albums.map((a) => a.album)).toEqual(['Album']);
    expect((await b.likes()).tracks.map((l) => l.trackId)).toEqual(['youtube:y1']);
    expect((await b.likedSongs()).entries.map((e) => e.trackId)).toEqual(['youtube:y1']);
    const lists = (await b.playlists()).playlists;
    expect(lists.map((p) => [p.name, p.trackCount])).toEqual([['Empty', 0], ['Mixed', 2]]);
    expect((await b.playlist(mixed.id)).entries.map((e) => [e.position, e.trackId])).toEqual([[0, 'youtube:y1'], [2, 'youtube:y1']]);
    await expect(b.playlist(onlySpotify.id)).rejects.toThrow(/not found/);

    // Editing the playlist while Spotify is off keeps the hidden song in its place.
    await b.setPlaylistEntries(mixed.id, ['youtube:y1']);
    b.setHiddenProviders([]);
    await flush();
    expect((await b.playlist(mixed.id)).entries.map((e) => e.trackId)).toEqual(['youtube:y1', 'spotify:s1']);
    expect((await b.playlist(onlySpotify.id)).entries.map((e) => e.trackId)).toEqual(['spotify:s2']);
    expect((await b.likes()).tracks.map((l) => l.trackId).sort()).toEqual(['spotify:s1', 'youtube:y1']);
    expect((await b.tracks({})).tracks).toHaveLength(3);
    expect((await b.playlists()).playlists.map((p) => p.name)).toEqual(['Empty', 'Mixed', 'Only Spotify']);
    expect(empty.entries).toEqual([]);
  });

  it('removing everything shown from a playlist keeps the hidden songs', async () => {
    const b = backend();
    await b.saveTracks([song('spotify', 's1'), song('youtube', 'y1')]);
    const pl = await b.createPlaylist('Mixed', ['spotify:s1', 'youtube:y1']);
    b.setHiddenProviders(['spotify']);
    await flush();
    const before = (await b.playlist(pl.id)).entries;
    await b.setPlaylistEntries(pl.id, []);
    // Undo puts back exactly what was shown, still around the hidden song.
    await b.restorePlaylistEntries(pl.id, before.map((e) => ({ trackId: e.trackId, title: e.track?.title ?? null, artist: e.track?.artist ?? null })));
    b.setHiddenProviders([]);
    await flush();
    expect((await b.playlist(pl.id)).entries.map((e) => e.trackId)).toEqual(['spotify:s1', 'youtube:y1']);
  });

  it('takes its songs out of the queue and Recently played (history comes back when on)', async () => {
    FakeAudio.reset();
    const engine = new PlaybackEngine(() => new FakeAudio(), (t) => `/s/${t.id}`);
    const player = new PlayerController(engine, null, 1);
    const loc: Track = { ...song('local', 'l1'), kind: 'local' };
    player.playTracks([loc, song('tidal', 't1'), { ...loc, id: 'local:l2', sourceId: 'l2' }]);
    await flush();
    player.next();
    await flush();
    expect(player.getSnapshot().history.map((t) => t.id)).toContain('local:l1');
    player.setHiddenProviders(['tidal']);
    await flush();
    expect(player.getSnapshot().queue.items.map((i) => i.track.id)).toEqual(['local:l1', 'local:l2']);
    player.setHiddenProviders([]);
    expect(player.getSnapshot().queue.items).toHaveLength(2);
  });
});

describe('TIDAL while paused (features.ts)', () => {
  it('counts as switched off and has no TIDAL service on the phone', async () => {
    const { TIDAL_ENABLED } = await import('../src/backend/features');
    const { isStreamingOn, streamingOff, setStreamingOn } = await import('../src/backend/streamingSwitch');
    expect(TIDAL_ENABLED).toBe(false);
    setStreamingOn('tidal', true);
    expect(isStreamingOn('tidal')).toBe(false);
    expect(streamingOff()).toContain('tidal');
    const deps: DeviceDeps = {
      demo: true,
      kv: new MemoryKV(), mediaLibrary: null, tidal: false,
      secrets: { get: async () => null, set: async () => {}, remove: async () => {} },
      localMediaUrl: (id) => id, localArtworkUrl: (id) => id, objectUrl: () => 'blob:x',
    };
    const b = new DeviceBackend(deps);
    expect(b.tidal).toBeUndefined();
    await b.saveTracks([song('tidal', 't1'), song('youtube', 'y1')]);
    b.setHiddenProviders(streamingOff());
    expect((await b.tracks({})).tracks.map((t) => t.id)).toEqual(['youtube:y1']);
  });
});

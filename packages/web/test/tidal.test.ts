import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Track } from '@ump/core';
import { PlaybackEngine } from '../src/player/engine';
import { PlayerController } from '../src/player/controller';
import { TidalExternalPlayer } from '../src/tidal/externalPlayer';
import type { TidalNative, TidalPlayerState } from '../src/backend/native';
import { DeviceBackend, type DeviceDeps } from '../src/backend/device';
import { MemoryKV } from '../src/backend/kv';
import { FakeAudio } from './fake-audio';

const tr = (id: string, providerId: string): Track => ({
  id: `${providerId}:${id}`, providerId, sourceId: id, kind: providerId === 'local' ? 'local' : 'streaming',
  title: id, artist: 'A', album: 'B', durationSec: 100, hasArtwork: false,
});
const td = (id: string) => tr(id, 'tidal');
const loc = (id: string) => tr(id, 'local');
const flush = () => new Promise((r) => setTimeout(r, 0));

/** Stands in for TidalPlugin.kt: records commands, lets tests push events, answers API requests. */
function fakeNative(api: (url: URL) => unknown = () => ({ data: [] })) {
  const log: string[] = [];
  const listeners: Record<string, ((d: never) => void)[]> = {};
  const n: TidalNative & { log: string[]; emit: (ev: string, d: unknown) => void; signedIn: boolean; failPlay?: string } = {
    log,
    signedIn: false,
    emit: (ev, d) => (listeners[ev] ?? []).forEach((cb) => cb(d as never)),
    configure: async ({ clientId, scopes }) => { log.push(`configure ${clientId} ${scopes.join(',')}`); return { restartNeeded: false }; },
    status: async () => ({ configured: true, signedIn: n.signedIn }),
    login: async () => void log.push('login'),
    logout: async () => { n.signedIn = false; log.push('logout'); },
    token: async () => (n.signedIn ? { token: 'T', userId: 'u1' } : { token: null, userId: null }),
    request: async ({ url }) => {
      log.push(`GET ${new URL(url).pathname}`);
      return { status: 200, body: JSON.stringify(api(new URL(url))) };
    },
    play: async ({ id, positionMs }) => { if (n.failPlay) throw new Error(n.failPlay); log.push(`play ${id} ${positionMs ?? 0}`); },
    pause: async () => void log.push('pause'),
    resume: async () => void log.push('resume'),
    seekTo: async ({ positionMs }) => void log.push(`seek ${positionMs}`),
    stop: async () => void log.push('stop'),
    addListener: (async (ev: string, cb: (d: never) => void) => { (listeners[ev] ??= []).push(cb); return { remove: async () => {} }; }) as TidalNative['addListener'],
  };
  return n;
}

const state = (id: string, s: TidalPlayerState['state'], positionMs: number, preview: string | null = null): TidalPlayerState =>
  ({ id, state: s, positionMs, durationMs: 100_000, preview });

describe('TIDAL songs in the player', () => {
  let engine: PlaybackEngine;
  let player: PlayerController;
  let native: ReturnType<typeof fakeNative>;
  beforeEach(() => {
    FakeAudio.reset();
    native = fakeNative();
    engine = new PlaybackEngine(() => new FakeAudio(), (t) => `/s/${t.id}`);
    player = new PlayerController(engine, null, 1);
    engine.addExternalPlayer(new TidalExternalPlayer(native, (m) => player.showNotice(m)));
  });

  it('plays TIDAL songs in one queue with every other source and moves on when one ends', async () => {
    player.playTracks([loc('L1'), td('T1'), loc('L2')]);
    await flush();
    FakeAudio.all.find((a) => a.src === '/s/local:L1')!.end();
    await flush();
    expect(native.log).toContain('play T1 0');
    native.emit('playerState', state('T1', 'PLAYING', 5000));
    expect(player.getSnapshot().engine).toMatchObject({ status: 'playing', currentTime: 5, duration: 100 });
    native.emit('ended', { id: 'T1' });
    await flush();
    expect(player.getSnapshot().current?.id).toBe('local:L2');
    // Our own element plays the next song; TIDAL is told to stop.
    expect(native.log).toContain('stop');
  });

  it('pauses, resumes and seeks TIDAL\'s player', async () => {
    player.playTracks([td('T1')]);
    await flush();
    native.emit('playerState', state('T1', 'PLAYING', 0));
    player.pause();
    player.play();
    player.seek(42);
    await flush();
    expect(native.log).toEqual(['play T1 0', 'pause', 'resume', 'seek 42000']);
  });

  it('explains previews caused by the developer app\'s access level, also when TIDAL gives no reason', async () => {
    player.playTracks([td('T1')]);
    await flush();
    native.emit('playerState', state('T1', 'PLAYING', 1000, 'PREVIEW'));
    expect(player.getSnapshot().notice).toMatch(/only lets this app play 30-second previews/);
  });

  it('ignores events of other songs, and reports TIDAL errors and previews', async () => {
    player.playTracks([td('T1'), td('T2')]);
    await flush();
    native.emit('playerState', state('OTHER', 'PLAYING', 9000));
    expect(player.getSnapshot().engine.currentTime).toBe(0);
    native.emit('playerState', state('T1', 'PLAYING', 1000, 'SUBSCRIPTION'));
    expect(player.getSnapshot().notice).toMatch(/30-second preview.*subscription/);
    native.emit('playerError', { id: 'T1', code: 'x', message: 'Your TIDAL subscription can\'t play this song' });
    await flush();
    // Like any failed song: skipped to the next one.
    expect(player.getSnapshot().current?.id).toBe('tidal:T2');
  });

  it('reports a refused play (e.g. not signed in) as a playback error', async () => {
    native.failPlay = 'Sign in to TIDAL in Settings to play TIDAL songs';
    player.playTracks([td('T1'), loc('L1')]);
    await flush(); await flush();
    expect(player.getSnapshot().current?.id).toBe('local:L1');
    // A song the user started reports why it was skipped, even before anything has played since start-up.
    expect(player.getSnapshot().notice).toMatch(/Sign in to TIDAL/);
  });

  it('treats TIDAL ending a song before any of it played as a failure, not the end of the song', async () => {
    player.playTracks([td('T1'), loc('L1')]);
    await flush();
    native.emit('ended', { id: 'T1' });
    await flush();
    expect(player.getSnapshot().current?.id).toBe('local:L1');
    expect(player.getSnapshot().notice).toMatch(/TIDAL stopped the song before it played/);
  });
});

describe('TidalService: sign-in, search and favourites import', () => {
  const tracksDoc = (ids: string[]) => ({
    data: ids.map((id) => ({ id, type: 'tracks', attributes: { title: `Song ${id}`, duration: 'PT1M' }, relationships: { artists: { data: [{ id: 'a', type: 'artists' }] }, albums: { data: [{ id: 'al', type: 'albums' }] } } })),
    included: [{ id: 'a', type: 'artists', attributes: { name: 'Band' } }],
  });
  const albumsDoc = { data: [{ id: 'al', type: 'albums', attributes: { title: 'Album' }, relationships: { artists: { data: [{ id: 'a', type: 'artists' }] }, coverArt: { data: [{ id: 'c', type: 'artworks' }] } } }],
    included: [{ id: 'a', type: 'artists', attributes: { name: 'Band' } }, { id: 'c', type: 'artworks', attributes: { files: [{ href: 'https://resources.tidal.com/c.jpg', meta: { width: 320 } }] } }] };
  const api = (u: URL) => {
    if (u.pathname.endsWith('/userCollectionTracks/me/relationships/items')) return { data: [{ id: '2', type: 'tracks' }, { id: '1', type: 'tracks' }], links: { self: '/' } };
    if (u.pathname.endsWith('/searchResults')) return { data: [{ id: 'sr1', type: 'searchResults' }] };
    if (u.pathname.endsWith('/relationships/tracks')) return { data: [{ id: '1', type: 'tracks' }], links: { self: '/' } };
    if (u.pathname.endsWith('/tracks')) return tracksDoc(u.searchParams.get('filter[id]')!.split(','));
    if (u.pathname.endsWith('/albums')) return albumsDoc;
    return { data: [] };
  };

  function setup() {
    const native = fakeNative(api);
    const deps: DeviceDeps = {
      demo: true,
      kv: new MemoryKV(), mediaLibrary: null,
      secrets: { get: async () => null, set: async () => {}, remove: async () => {} },
      localMediaUrl: (id) => id, localArtworkUrl: (id) => id, objectUrl: () => 'blob:x',
      tidalNative: native,
    };
    return { b: new DeviceBackend(deps), native };
  }

  it('checks the client ID, sets up TIDAL\'s SDK and opens its sign-in', async () => {
    const { b, native } = setup();
    expect((await b.tidal!.setClientId('has space')).ok).toBe(false);
    expect((await b.tidal!.setClientId('AbCdEf123456')).ok).toBe(true);
    expect(native.log).toContain('configure AbCdEf123456 search.read,collection.read,playlists.read,playback,user.read,entitlements.read');
    await b.tidal!.signIn();
    expect(native.log).toContain('login');
    expect((await b.tidal!.status()).signedIn).toBe(false);
    native.emit('authResult', { ok: false, error: 'TIDAL sign-in was cancelled' });
    await vi.waitFor(async () => expect((await b.tidal!.status()).sync.error).toBe('TIDAL sign-in was cancelled'));
  });

  it('searches through the plugin, and imports favourites as likes once', async () => {
    const { b, native } = setup();
    await b.tidal!.setClientId('AbCdEf123456');
    native.signedIn = true;
    native.emit('authResult', { ok: true, error: null });
    await vi.waitFor(async () => expect((await b.tidal!.status()).sync.at).not.toBeNull());
    expect((await b.likes()).tracks.map((l) => l.trackId).sort()).toEqual(['tidal:1', 'tidal:2']);
    const saved = (await b.tracks({ provider: 'tidal' })).tracks;
    expect(saved.map((t) => t.title).sort()).toEqual(['Song 1', 'Song 2']);
    expect(b.artworkUrl(saved[0])).toBe('https://resources.tidal.com/c.jpg');
    expect(b.streamUrl(saved[0])).toMatch(/^about:invalid/);

    const page = await b.tidal!.searchSongs('song');
    expect(page.items.map((t) => [t.id, t.artist, t.album])).toEqual([['tidal:1', 'Band', 'Album']]);

    // Un-liking one here sticks through the next import.
    await b.setTracksLiked(['tidal:1'], false);
    await b.tidal!.syncLibrary();
    expect((await b.likes()).tracks.map((l) => l.trackId)).toEqual(['tidal:2']);

    await b.tidal!.signOut();
    expect(native.log).toContain('logout');
    expect((await b.tidal!.status()).signedIn).toBe(false);
  });
});

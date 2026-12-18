import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Track } from '@ump/core';
import { SPOTIFY_NOT_ADDED_MESSAGE } from '@ump/core';
import { PlaybackEngine } from '../src/player/engine';
import { PlayerController } from '../src/player/controller';
import { SpotifyExternalPlayer } from '../src/spotify/externalPlayer';
import type { SpotifyNative, SpotifyPlayerState } from '../src/backend/native';
import { SpotifyService } from '../src/backend/spotify';
import { DeviceBackend, type DeviceDeps } from '../src/backend/device';
import { MemoryKV } from '../src/backend/kv';
import { FakeAudio } from './fake-audio';

const tr = (id: string, providerId: string): Track => ({
  id: `${providerId}:${id}`, providerId, sourceId: id, kind: providerId === 'local' ? 'local' : 'streaming',
  title: id, artist: 'A', album: 'B', durationSec: 100, hasArtwork: false,
});
const sp = (id: string) => tr(id, 'spotify');
const loc = (id: string) => tr(id, 'local');
const flush = () => new Promise((r) => setTimeout(r, 0));

/** Stands in for the Android plugin: records commands and lets tests push player states. */
function fakeNative() {
  const log: string[] = [];
  const listeners: Record<string, ((d: never) => void)[]> = {};
  const n: SpotifyNative & { log: string[]; emit: (s: SpotifyPlayerState) => void; fail?: string } = {
    log,
    emit: (s) => (listeners.playerState ?? []).forEach((cb) => cb(s as never)),
    isInstalled: async () => ({ installed: true }),
    openAuth: async ({ url }) => void log.push(`auth ${url}`),
    openStore: async () => {},
    connect: async ({ clientId }) => { if (n.fail) throw new Error(n.fail); log.push(`connect ${clientId}`); },
    disconnect: async () => void log.push('disconnect'),
    play: async ({ uri }) => void log.push(`play ${uri}`),
    pause: async () => void log.push('pause'),
    resume: async () => void log.push('resume'),
    seekTo: async ({ ms }) => void log.push(`seek ${ms}`),
    addListener: (async (ev: string, cb: (d: never) => void) => { (listeners[ev] ??= []).push(cb); return { remove: async () => {} }; }) as SpotifyNative['addListener'],
  };
  return n;
}

let engine: PlaybackEngine;
let player: PlayerController;
let native: ReturnType<typeof fakeNative>;
beforeEach(() => {
  FakeAudio.reset();
  native = fakeNative();
  engine = new PlaybackEngine(() => new FakeAudio(), (t) => `/s/${t.id}`);
  engine.addExternalPlayer(new SpotifyExternalPlayer(native, async () => 'cid'));
  player = new PlayerController(engine, null, 1);
});

describe('Spotify songs in the player', () => {
  it('plays Spotify songs in one queue with every other source', async () => {
    player.playTracks([loc('L1'), sp('S1'), loc('L2')]);
    await flush();
    expect(player.getSnapshot().queue.items.map((i) => i.track.id)).toEqual(['local:L1', 'spotify:S1', 'local:L2']);
    // A Spotify song is next: Spotify is woken up already, so it starts quickly.
    expect(native.log).toEqual(['connect cid']);
    FakeAudio.all.find((a) => a.src === '/s/local:L1')!.end();
    await flush();
    expect(player.getSnapshot().current!.id).toBe('spotify:S1');
    expect(native.log.at(-1)).toBe('play spotify:track:S1');
    native.emit({ uri: 'spotify:track:S1', paused: false, positionMs: 1000, durationMs: 100000 });
    native.emit({ uri: 'spotify:track:S1', paused: true, positionMs: 99_500, durationMs: 100000 });
    await flush();
    expect(player.getSnapshot().current!.id).toBe('local:L2');
  });

  it('plays when the song is picked while the early connect is still running (one connection, not two)', async () => {
    let finish!: () => void;
    let calls = 0;
    native.connect = async () => { calls++; await new Promise<void>((r) => { finish = r; }); native.log.push('connect cid'); };
    player.playTracks([loc('L1'), sp('S1')]); // S1 is next: connects early
    await flush();
    player.next(); // the user skips to it before Spotify answered
    await flush();
    expect(calls).toBe(1);
    finish();
    await flush();
    expect(native.log).toEqual(['connect cid', 'play spotify:track:S1']);
    expect(player.getSnapshot().current!.id).toBe('spotify:S1');
  });

  it('shows playing when Spotify reports it before its play command has answered', async () => {
    let answer!: () => void;
    native.play = async ({ uri }) => {
      native.emit({ uri, paused: false, positionMs: 0, durationMs: 100000 }); // Spotify is already playing
      await new Promise<void>((r) => { answer = r; });
      native.log.push(`play ${uri}`);
    };
    player.playTracks([sp('S1')]);
    await flush();
    expect(player.getSnapshot().engine.status).toBe('loading');
    answer();
    await flush();
    expect(player.getSnapshot().engine.status).toBe('playing'); // no further report needed
  });

  it('adds Spotify songs to any queue', () => {
    player.playTracks([loc('L1')]);
    player.enqueue([sp('S1'), loc('L2')]);
    player.playNext([sp('S0')]);
    expect(player.getSnapshot().queue.items.map((i) => i.track.id)).toEqual(['local:L1', 'spotify:S0', 'spotify:S1', 'local:L2']);
    expect(player.getSnapshot().notice).toBeNull();
  });

  it('mirrors Spotify state and moves on when Spotify finishes the song or moves to another', async () => {
    player.playTracks([sp('S1'), sp('S2'), sp('S3')]);
    await flush();
    native.emit({ uri: 'spotify:track:S1', paused: false, positionMs: 5000, durationMs: 100000 });
    expect(player.getSnapshot().engine).toMatchObject({ status: 'playing', currentTime: 5, duration: 100 });
    // Spotify stops at the end of the song.
    native.emit({ uri: 'spotify:track:S1', paused: true, positionMs: 99_500, durationMs: 100000 });
    await flush();
    expect(player.getSnapshot().current!.id).toBe('spotify:S2');
    expect(native.log.at(-1)).toBe('play spotify:track:S2');
    // Spotify's autoplay starts something else after S2: ours is over, so S3 plays.
    native.emit({ uri: 'spotify:track:S2', paused: false, positionMs: 1000, durationMs: 100000 });
    native.emit({ uri: 'spotify:track:OTHER', paused: false, positionMs: 0, durationMs: 200000 });
    await flush();
    expect(player.getSnapshot().current!.id).toBe('spotify:S3');
  });

  it('pauses, resumes and seeks the Spotify app; keeps playing in the background', async () => {
    player.playTracks([sp('S1')]);
    await flush();
    native.emit({ uri: 'spotify:track:S1', paused: false, positionMs: 0, durationMs: 100000 });
    player.setHidden(true); // screen off: unlike YouTube, Spotify songs keep playing
    expect(player.getSnapshot().current!.id).toBe('spotify:S1');
    expect(native.log).not.toContain('pause');
    player.pause();
    player.play();
    player.seek(42);
    await flush();
    expect(native.log.slice(-3)).toEqual(['pause', 'resume', 'seek 42000']);
  });

  it('reports a failed connection as a playback error', async () => {
    native.fail = 'Install the Spotify app to play Spotify songs';
    player.playTracks([sp('S1')]);
    await flush(); await flush();
    expect(player.getSnapshot().engine.error ?? player.getSnapshot().notice).toMatch(/Install the Spotify app/);
  });

  it('pauses Spotify when another source takes over', async () => {
    player.playTracks([sp('S1')]);
    await flush();
    native.emit({ uri: 'spotify:track:S1', paused: false, positionMs: 0, durationMs: 100000 });
    player.playTracks([loc('L1')]);
    expect(native.log.at(-1)).toBe('pause');
  });
});

describe('SpotifyService: sign-in and library import', () => {
  let grantedScope: string | undefined;
  const api = (routes: Record<string, unknown>) => (async (input: string, init?: RequestInit) => {
    const u = new URL(input);
    if (u.host === 'accounts.spotify.com') {
      const body = new URLSearchParams(String(init?.body));
      return new Response(JSON.stringify({ access_token: `AT-${body.get('grant_type')}`, refresh_token: 'RT', expires_in: 3600, scope: grantedScope }));
    }
    // Spotify's own mixes: refused to apps in development mode.
    if (u.pathname.startsWith('/v1/playlists/mix/')) return new Response('{"error":{"status":403,"message":"Forbidden"}}', { status: 403 });
    const key = Object.keys(routes).find((k) => u.pathname === `/v1${k}`);
    return key ? new Response(JSON.stringify(routes[key])) : new Response('{"error":{"message":"nope"}}', { status: 404 });
  }) as unknown as typeof fetch;
  const album = { id: 'al', name: 'Album', artists: [{ name: 'Band' }], images: [{ url: 'https://i.scdn.co/image/x', width: 300 }] };
  const song = (id: string) => ({ id, name: `Song ${id}`, artists: [{ name: 'Band' }], album, duration_ms: 1000 });

  function setup(o: { kv?: MemoryKV } = {}) {
    grantedScope = undefined;
    const secrets = new Map<string, string>();
    const store = new Map<string, string>();
    const deps: DeviceDeps = {
      demo: true,
      kv: o.kv ?? new MemoryKV(), mediaLibrary: null,
      secrets: { get: async (k) => secrets.get(k) ?? null, set: async (k, v) => void secrets.set(k, v), remove: async (k) => void secrets.delete(k) },
      localMediaUrl: (id) => id, localArtworkUrl: (id) => id, objectUrl: () => 'blob:x',
      spotifyNative: native,
      fetch: api({
        '/me': { id: 'u', display_name: 'Me', product: 'premium' },
        '/me/tracks': { items: [{ track: song('1') }, { track: song('2') }], next: null, total: 2 },
        '/me/playlists': { items: [{ id: 'p1', name: 'Road trip', snapshot_id: 's1', tracks: { total: 1 } }, { id: 'mix', name: 'Daily Mix 1', snapshot_id: 's2', items: { total: 50 } }], next: null },
        '/playlists/p1/items': { items: [{ item: song('3') }], next: null },
      }),
    };
    const b = new DeviceBackend(deps);
    (b.spotify as unknown as { deps: { storage: unknown } }).deps.storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
    return { b, secrets };
  }

  it('checks the client ID, signs in with PKCE and keeps only the refresh token, in secure storage', async () => {
    const { b, secrets } = setup();
    expect((await b.spotify.setClientId('nope')).ok).toBe(false);
    expect((await b.spotify.setClientId('0123456789abcdef')).message).toMatch(/Too short/);
    expect((await b.spotify.setClientId(' 0123456789ABCDEF 0123456789abcdef\n')).ok).toBe(true);
    expect((await b.spotify.status()).clientId).toBe('0123456789abcdef0123456789abcdef');
    expect((await b.spotify.setClientId('0123456789abcdef0123456789abcdef')).ok).toBe(true);
    await b.spotify.signIn();
    const auth = new URL(native.log.find((l) => l.startsWith('auth '))!.slice(5));
    expect(auth.searchParams.get('redirect_uri')).toBe('unifiedplayer://spotify-callback');
    await b.spotify.completeSignIn(`unifiedplayer://spotify-callback?code=C&state=${auth.searchParams.get('state')}`);
    const st = await b.spotify.status();
    expect(st).toMatchObject({ signedIn: true, user: 'Me', premium: true });
    expect([...secrets.keys()]).toEqual(['spotify.refreshToken']);
    // A redirect that doesn't match the sign-in we started is refused.
    await b.spotify.signIn();
    await b.spotify.completeSignIn('unifiedplayer://spotify-callback?code=C&state=forged');
    expect((await b.spotify.status()).sync.error).toMatch(/didn't match/);
  });

  it('says how to add the account when Spotify refuses it (not in User Management)', async () => {
    const { b } = setup();
    await b.spotify.setClientId('0123456789abcdef0123456789abcdef');
    await b.spotify.signIn();
    const state = new URL(native.log.filter((l) => l.startsWith('auth ')).at(-1)!.slice(5)).searchParams.get('state');
    await b.spotify.completeSignIn(`unifiedplayer://spotify-callback?code=C&state=${state}`);
    (b.spotify as unknown as { client: { me: () => Promise<never> } }).client.me = async () => { throw new Error(SPOTIFY_NOT_ADDED_MESSAGE); };
    const st = await b.spotify.status();
    expect(st.sync.error).toBe(SPOTIFY_NOT_ADDED_MESSAGE);
    expect(st.sync.error).toMatch(/User Management/);
  });

  it('asks for a new sign-in when the saved one lacks a permission this version needs', async () => {
    const { b, secrets } = setup();
    await b.spotify.setClientId('0123456789abcdef0123456789abcdef');
    secrets.set('spotify.refreshToken', 'OLD'); // signed in with an older version
    (b.spotify as unknown as { signedIn: boolean }).signedIn = true;
    grantedScope = 'user-library-read playlist-read-private playlist-read-collaborative';
    await expect(b.spotify.searchSongs('x')).rejects.toThrow(/new sign-in/);
    const st = await b.spotify.status();
    expect(st.signedIn).toBe(false);
    expect(st.sync.error).toMatch(/Sign in to Spotify/);
    expect(secrets.has('spotify.refreshToken')).toBe(false);
    // Signing in again with every permission works.
    grantedScope = undefined;
    await b.spotify.signIn();
    const state = new URL(native.log.filter((l) => l.startsWith('auth ')).at(-1)!.slice(5)).searchParams.get('state');
    await b.spotify.completeSignIn(`unifiedplayer://spotify-callback?code=C&state=${state}`);
    expect(await b.spotify.status()).toMatchObject({ signedIn: true, sync: { error: null } });
  });

  it('imports nothing by itself, only the liked songs and playlists the user picks', async () => {
    const { b } = setup();
    await b.spotify.setClientId('0123456789abcdef0123456789abcdef');
    await b.spotify.signIn();
    const state = new URL(native.log.find((l) => l.startsWith('auth '))!.slice(5)).searchParams.get('state');
    await b.spotify.completeSignIn(`unifiedplayer://spotify-callback?code=C&state=${state}`);
    await new Promise((r) => setTimeout(r, 20));
    expect((await b.spotify.status()).sync.at).toBeNull();
    expect((await b.likes()).tracks).toEqual([]);
    expect((await b.playlists()).playlists).toEqual([]);

    const choices = await b.spotify.importChoices();
    expect(choices.map((c) => [c.id, c.name, c.imported])).toEqual([['liked', 'Liked Songs', false], ['p1', 'Road trip', false], ['mix', 'Daily Mix 1', false]]);
    // Only liked songs.
    expect(await b.spotify.importSelected(['liked'])).toEqual({ playlists: 0, likes: 2, skipped: [], replaced: 0, unavailable: 0 });
    expect((await b.likes()).tracks.map((l) => l.trackId).sort()).toEqual(['spotify:1', 'spotify:2']);
    expect((await b.playlists()).playlists).toEqual([]);
    // Then the playlist: it lands in Playlists, marked as Spotify.
    await b.spotify.importSelected(['p1']);
    const pls = (await b.playlists()).playlists;
    expect(pls.map((p) => [p.name, p.source])).toEqual([['Road trip', { service: 'spotify', remoteId: 'p1' }]]);
    expect((await b.playlist(pls[0].id)).source).toEqual({ service: 'spotify', remoteId: 'p1' });
    expect((await b.playlist(pls[0].id)).entries.map((e) => e.trackId)).toEqual(['spotify:3']);
    expect(b.artworkUrl((await b.tracks({ provider: 'spotify' })).tracks[0])).toBe('https://i.scdn.co/image/x');
    expect((await b.spotify.importChoices())[1]).toMatchObject({ imported: true, appId: pls[0].id });
    // Importing it again or Update refreshes the same playlist instead of adding a copy.
    await b.setPlaylistEntries(pls[0].id, []);
    await b.spotify.importSelected(['p1']);
    await b.setPlaylistEntries(pls[0].id, []);
    await b.spotify.updatePlaylist(pls[0].id, 'p1');
    expect((await b.playlists()).playlists.map((p) => [p.id, p.trackCount])).toEqual([[pls[0].id, 1]]);
    // Un-liking stays un-liked when liked songs are imported again; a deleted playlist comes back only if picked.
    await b.setTracksLiked(['spotify:1'], false);
    await b.deletePlaylist(pls[0].id);
    await b.spotify.importSelected(['liked']);
    expect((await b.likes()).tracks.map((l) => l.trackId)).toEqual(['spotify:2']);
    expect((await b.playlists()).playlists).toEqual([]);
    await b.spotify.importSelected(['p1']);
    expect((await b.playlists()).playlists.map((p) => p.name)).toEqual(['Road trip']);
    // A playlist Spotify won't share is skipped with a reason; the others still come across.
    await b.deletePlaylist((await b.playlists()).playlists[0].id);
    const r = await b.spotify.importSelected(['mix', 'p1']);
    expect(r.playlists).toBe(1);
    expect(r.skipped.map((x) => x.name)).toEqual(['Daily Mix 1']);
    expect(r.skipped[0].reason).toMatch(/made by Spotify/);
    expect((await b.playlists()).playlists.map((p) => p.name)).toEqual(['Road trip']);
  });

  it('marks playlists imported by older versions as Spotify playlists', async () => {
    const kv = new MemoryKV();
    const first = setup({ kv });
    const pl = await first.b.createPlaylist('Old import', []);
    await kv.set('spotify.sync.v1', { at: '2026-01-01T00:00:00Z', songs: 0, playlists: 1, importedLikes: [], playlistMap: { p1: { appId: pl.id, snapshot: 's1' } } });
    const { b } = setup({ kv });
    await vi.waitFor(async () => expect((await b.playlists()).playlists[0]?.source).toEqual({ service: 'spotify', remoteId: 'p1' }));
  });
});

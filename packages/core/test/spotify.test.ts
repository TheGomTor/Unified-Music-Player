import { describe, it, expect } from 'vitest';
import { SpotifyClient, SpotifyError, spotifyToTrack, spotifyAuthorizeUrl, spotifyTokenRequest, pickImage, isSpotifyTrack, spotifyTrackUri, missingSpotifyScopes, SPOTIFY_SCOPES, SPOTIFY_REAUTH_MESSAGE, checkSpotifyClientId, isSpotifyNotAdded, SPOTIFY_NOT_ADDED_MESSAGE } from '../src/spotify';

const album = { id: 'al1', name: 'Album', artists: [{ name: 'Band' }], images: [{ url: 'big', width: 640 }, { url: 'mid', width: 300 }, { url: 'small', width: 64 }], release_date: '2001-05-02', total_tracks: 2 };
const sp = (id: string, extra: object = {}) => ({ id, name: `Song ${id}`, artists: [{ name: 'Band' }, { name: 'Guest' }], album, duration_ms: 201_400, track_number: 3, disc_number: 1, ...extra });

function fake(routes: Record<string, (u: URL) => unknown>, status = 200) {
  const calls: string[] = [];
  const f = (async (input: string, init?: RequestInit) => {
    const u = new URL(input);
    calls.push(u.pathname + u.search);
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    const key = Object.keys(routes).find((k) => u.pathname.endsWith(k));
    if (!key) return new Response('{}', { status: 404 });
    return new Response(JSON.stringify(routes[key](u)), { status });
  }) as unknown as typeof fetch;
  return { f, calls };
}
const client = (f: typeof fetch) => new SpotifyClient({ token: async () => 'tok' }, f);

describe('spotify', () => {
  it('converts tracks, skipping local files and episodes', () => {
    const t = spotifyToTrack(sp('a'))!;
    expect(t).toMatchObject({ id: 'spotify:a', providerId: 'spotify', sourceId: 'a', kind: 'streaming', title: 'Song a', artist: 'Band, Guest', album: 'Album', albumArtist: 'Band', trackNo: 3, discNo: 1, year: 2001, durationSec: 201, hasArtwork: true });
    expect(isSpotifyTrack(t)).toBe(true);
    expect(spotifyTrackUri(t)).toBe('spotify:track:a');
    expect(spotifyToTrack(sp('b', { is_local: true }))).toBeNull();
    expect(spotifyToTrack(sp('c', { type: 'episode' }))).toBeNull();
    expect(spotifyToTrack({ ...sp('d'), id: null })).toBeNull();
    expect(pickImage(album.images)).toBe('mid');
  });

  it('searches songs and albums with paging', async () => {
    const { f, calls } = fake({
      '/search': (u) => (u.searchParams.get('type') === 'track'
        ? { tracks: { items: [sp('a'), sp('b', { is_local: true })], total: 40, next: 'x' } }
        : { albums: { items: [album], total: 1, next: null } }),
    });
    const songs = await client(f).searchSongs('band', 20);
    expect(songs.items.map((s) => s.track.id)).toEqual(['spotify:a']);
    expect(songs.items[0].artworkUrl).toBe('mid');
    expect(songs.next).toBe(30);
    expect(calls[0]).toContain('offset=20');
    expect(calls[0]).toContain('limit=10'); // Spotify's maximum for apps in development mode
    expect(calls[0]).toContain('market=from_token');
    const albums = await client(f).searchAlbums('band');
    expect(albums.items[0]).toMatchObject({ id: 'al1', title: 'Album', artist: 'Band', year: 2001, trackCount: 2 });
    expect(albums.next).toBeNull();
  });

  it('sends a smaller page size again when Spotify refuses one', async () => {
    const { f, calls } = fake({
      '/me/tracks': (u) => (Number(u.searchParams.get('limit')) > 10
        ? { error: { status: 400, message: 'Invalid limit' } }
        : u.searchParams.get('offset') === '0' ? { items: [{ track: sp('1') }], next: 'more', total: 2 } : { items: [{ track: sp('2') }], next: null, total: 2 }),
    });
    const f400 = (async (input: string, init?: RequestInit) => {
      const r = await f(input, init);
      return Number(new URL(input).searchParams.get('limit')) > 10 ? new Response(await r.text(), { status: 400 }) : r;
    }) as typeof fetch;
    expect((await client(f400).likedSongs()).map((s) => s.track.sourceId)).toEqual(['1', '2']);
    expect(calls.map((c) => new URLSearchParams(c.split('?')[1]).get('limit'))).toEqual(['50', '10', '10']);
    expect(calls[2]).toContain('offset=1'); // pages follow the songs actually received
  });

  it('reads all liked songs and playlist songs across pages', async () => {
    const { f } = fake({
      '/me/tracks': (u) => (u.searchParams.get('offset') === '0'
        ? { items: [{ track: sp('1') }, { track: null }], next: 'more', total: 3 }
        : { items: [{ track: sp('2') }], next: null, total: 3 }),
      '/tracks': () => ({ items: [{ track: sp('p1') }, { track: sp('ep', { type: 'episode' }) }], next: null }),
      '/me/playlists': () => ({ items: [{ id: 'pl', name: 'Mix', snapshot_id: 's1', images: null, tracks: { total: 2 } }, null], next: null }),
    });
    expect((await client(f).likedSongs()).map((s) => s.track.sourceId)).toEqual(['1', '2']);
    expect(await client(f).playlists()).toEqual([{ id: 'pl', name: 'Mix', snapshotId: 's1', trackCount: 2, artworkUrl: null }]);
    expect((await client(f).playlistSongs('pl')).map((s) => s.track.sourceId)).toEqual(['p1']);
  });

  it('maps errors to readable messages', async () => {
    const { f } = fake({ '/search': () => ({ error: { message: 'nope' } }) }, 401);
    await expect(client(f).searchSongs('x')).rejects.toThrow(/expired/);
    const none = new SpotifyClient({ token: async () => null }, f);
    await expect(none.searchSongs('x')).rejects.toBeInstanceOf(SpotifyError);
  });

  it('spots sign-ins that lack a permission', async () => {
    expect(missingSpotifyScopes(null)).toEqual([]);
    expect(missingSpotifyScopes(SPOTIFY_SCOPES.join(' '))).toEqual([]);
    expect(missingSpotifyScopes('user-library-read playlist-read-private playlist-read-collaborative')).toEqual(['user-read-private']);
    const { f } = fake({ '/search': () => ({ error: { status: 403, message: 'Insufficient client scope' } }) }, 403);
    const seen: SpotifyError[] = [];
    const c = new SpotifyClient({ token: async () => 'tok', onError: (e) => void seen.push(e) }, f);
    await expect(c.searchSongs('x')).rejects.toMatchObject({ needsSignIn: true, message: SPOTIFY_REAUTH_MESSAGE });
    expect(seen).toHaveLength(1);
  });

  it('builds the PKCE sign-in URL and exchanges tokens', async () => {
    const u = new URL(spotifyAuthorizeUrl({ clientId: 'cid', redirectUri: 'unifiedplayer://spotify-callback', challenge: 'ch', state: 'st' }));
    expect(u.host).toBe('accounts.spotify.com');
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ client_id: 'cid', response_type: 'code', code_challenge_method: 'S256', code_challenge: 'ch', state: 'st' });
    expect(u.searchParams.get('scope')).toContain('user-library-read');
    expect(u.searchParams.get('scope')).toContain('user-read-private'); // needed by market=from_token
    let body = '';
    const ok = (async (_: string, init?: RequestInit) => { body = String(init?.body); return new Response(JSON.stringify({ access_token: 'A', refresh_token: 'R', expires_in: 3600 })); }) as unknown as typeof fetch;
    expect(await spotifyTokenRequest({ grant_type: 'authorization_code', code: 'c' }, 1000, ok)).toEqual({ accessToken: 'A', refreshToken: 'R', expiresAt: 3_601_000, scope: null });
    expect(body).toContain('grant_type=authorization_code');
    const bad = (async () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })) as unknown as typeof fetch;
    await expect(spotifyTokenRequest({}, 0, bad)).rejects.toThrow(/expired/);
  });
});

describe('checkSpotifyClientId', () => {
  const id = '0123456789abcdef0123456789abcdef';
  it('accepts a clean ID and tidies spaces, line breaks and case', () => {
    expect(checkSpotifyClientId(id)).toEqual({ clean: id, ok: true, problem: null });
    expect(checkSpotifyClientId(` ${id.slice(0, 10)} \n${id.slice(10).toUpperCase()}​ `)).toMatchObject({ clean: id, ok: true });
  });
  it('picks the ID out of a longer paste', () => {
    expect(checkSpotifyClientId(`Client ID ${id}`)).toMatchObject({ clean: id, ok: true });
  });
  it('says plainly what is wrong', () => {
    expect(checkSpotifyClientId('')).toEqual({ clean: '', ok: false, problem: null });
    expect(checkSpotifyClientId(id.slice(0, 20)).problem).toMatch(/Too short: 20 of 32/);
    expect(checkSpotifyClientId(id + 'ab').problem).toMatch(/Too long: 34/);
    expect(checkSpotifyClientId('unifiedplayer://spotify-callback').problem).toMatch(/redirect address/);
    expect(checkSpotifyClientId('ghijklmnopqrstuvwxyzghijklmnopqr').problem).toMatch(/0–9 and the letters a–f/);
  });
});

describe('Spotify accounts not in User Management', () => {
  it('turns the refusal into steps', async () => {
    expect(isSpotifyNotAdded('User not registered in the Developer Dashboard')).toBe(true);
    expect(isSpotifyNotAdded('Insufficient client scope')).toBe(false);
    const fetchFn = async () => new Response(JSON.stringify({ error: { status: 403, message: 'User not registered in the Developer Dashboard' } }), { status: 403 });
    const c = client(fetchFn as typeof fetch);
    await expect(c.me()).rejects.toThrow(SPOTIFY_NOT_ADDED_MESSAGE);
  });
});

import { describe, it, expect } from 'vitest';
import { AudiusClient, audiusPlayable, audiusToTrack, audiusStreamUrl, isAudiusTrack, type AudiusRawTrack } from '../src/audius';

const art = { '150x150': 'https://c/150.jpg', '480x480': 'https://c/480.jpg', '1000x1000': 'https://c/1000.jpg' };
const raw = (id: string, extra: Partial<AudiusRawTrack> = {}): AudiusRawTrack => ({
  id, title: `Song ${id}`, duration: 201, genre: 'Electronic', release_date: '2023-05-01T00:00:00Z', artwork: art,
  permalink: `/artist/song-${id}`, is_streamable: true, user: { id: 'u1', name: 'The Artist', handle: 'theartist' }, ...extra,
});

function fakeFetch(routes: Record<string, unknown>, seen: string[] = []): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const u = new URL(String(input));
    seen.push(u.pathname + u.search);
    const body = routes[u.pathname];
    if (body === undefined) return new Response('{}', { status: 404 });
    return new Response(JSON.stringify({ data: body }), { status: 200 });
  }) as typeof fetch;
}

describe('Audius', () => {
  it('turns a song into a track with its cover, length and year', () => {
    const t = audiusToTrack(raw('Ab1'));
    expect(t).toMatchObject({ id: 'audius:Ab1', providerId: 'audius', sourceId: 'Ab1', kind: 'streaming', title: 'Song Ab1', artist: 'The Artist', album: 'Song Ab1', durationSec: 201, year: 2023, genre: 'Electronic', artworkUrl: 'https://c/480.jpg', hasArtwork: true });
    expect(isAudiusTrack(t)).toBe(true);
  });

  it('leaves out songs not everyone can hear in full', () => {
    expect(audiusPlayable(raw('a'))).toBe(true);
    expect(audiusPlayable(raw('b', { is_streamable: false }))).toBe(false);
    expect(audiusPlayable(raw('c', { is_stream_gated: true }))).toBe(false);
    expect(audiusPlayable(raw('d', { stream_conditions: { usdc_purchase: { price: 100 } } }))).toBe(false);
    expect(audiusPlayable(raw('e', { is_delete: true }))).toBe(false);
    expect(audiusPlayable(raw('f', { stream_conditions: null }))).toBe(true);
  });

  it('searches songs with the app name, pages by 20 and keeps only playable ones', async () => {
    const seen: string[] = [];
    const many = Array.from({ length: 20 }, (_, i) => raw(`s${i}`, i === 3 ? { is_stream_gated: true } : {}));
    const c = new AudiusClient({ fetch: fakeFetch({ '/v1/tracks/search': many }, seen), baseUrl: 'https://api.test/v1' });
    const r = await c.searchTracks('daft punk');
    expect(r.items).toHaveLength(19);
    expect(r.next).toBe(20);
    expect(seen[0]).toContain('query=daft+punk');
    expect(seen[0]).toContain('app_name=Tunebridge');
    const short = new AudiusClient({ fetch: fakeFetch({ '/v1/tracks/search': [raw('x')] }), baseUrl: 'https://api.test/v1' });
    expect((await short.searchTracks('x')).next).toBeNull();
  });

  it('opens an album with track numbers and counts the songs left out', async () => {
    const c = new AudiusClient({ baseUrl: 'https://api.test/v1', fetch: fakeFetch({
      '/v1/playlists/P1': [{ id: 'P1', playlist_name: 'Big Album', is_album: true, user: { id: 'u1', name: 'The Artist' }, artwork: art, permalink: '/theartist/album/big-album', release_date: '2021-02-02' }],
      '/v1/playlists/P1/tracks': [raw('t1'), raw('t2', { is_stream_gated: true }), raw('t3')],
    }) });
    const r = await c.playlist('P1');
    expect(r.playlist).toMatchObject({ title: 'Big Album', artist: 'The Artist', isAlbum: true, year: 2021, url: 'https://audius.co/theartist/album/big-album', trackCount: 3 });
    expect(r.tracks.map((t) => [t.title, t.trackNo, t.album])).toEqual([['Song t1', 1, 'Big Album'], ['Song t3', 2, 'Big Album']]);
    expect(r.leftOut).toBe(1);
  });

  it('finds artists and their songs and playlists', async () => {
    const c = new AudiusClient({ baseUrl: 'https://api.test/v1', fetch: fakeFetch({
      '/v1/users/search': [{ id: 'u1', name: 'The Artist', handle: 'theartist', follower_count: 12, track_count: 3, profile_picture: art }, { id: 'u2', name: 'Gone', is_deactivated: true }],
      '/v1/users/u1/tracks': [raw('a'), raw('b')],
      '/v1/users/u1/playlists': [{ id: 'L1', playlist_name: 'Mix', track_count: 4 }, { id: 'L2', playlist_name: 'Secret', is_private: true }],
      '/v1/users/u1/albums': [{ id: 'A1', playlist_name: 'Debut', is_album: true, track_count: 8 }],
    }) });
    const users = await c.searchUsers('artist');
    expect(users.items.map((u) => [u.name, u.url, u.followers])).toEqual([['The Artist', 'https://audius.co/theartist', 12]]);
    expect((await c.userTracks('u1')).items.map((t) => t.id)).toEqual(['audius:a', 'audius:b']);
    expect((await c.userPlaylists('u1')).map((p) => [p.title, p.isAlbum])).toEqual([['Debut', true], ['Mix', false]]);
  });

  it('says plainly when Audius refuses or is out of reach', async () => {
    const down = new AudiusClient({ fetch: (async () => { throw new TypeError('offline'); }) as unknown as typeof fetch });
    await expect(down.searchTracks('x')).rejects.toThrow("Couldn't reach Audius: offline");
    const busy = new AudiusClient({ fetch: (async () => new Response('', { status: 429 })) as unknown as typeof fetch });
    await expect(busy.searchTracks('x')).rejects.toThrow('limiting requests');
  });

  it('builds the stream address the phone proxy fetches', () => {
    expect(audiusStreamUrl('Ab1')).toBe('https://api.audius.co/v1/tracks/Ab1/stream?app_name=Tunebridge');
  });
});

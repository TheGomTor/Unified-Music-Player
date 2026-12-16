import { describe, expect, it } from 'vitest';
import { TidalClient, TidalError, isoDurationSec, isTidalClientId, nextCursor, pickArtwork } from '../src/tidal';

type Route = (url: URL) => unknown;

function fakeFetch(routes: Record<string, Route>, calls: string[] = []) {
  return (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    calls.push(url.pathname + url.search);
    const key = Object.keys(routes).find((k) => url.pathname.endsWith(k));
    if (!key) return new Response(JSON.stringify({ errors: [{ detail: 'not found' }] }), { status: 404 });
    const body = routes[key](url) as { __status?: number };
    if (body && body.__status) return new Response(JSON.stringify({ errors: [{ detail: 'bad include' }] }), { status: body.__status });
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
}

const artwork = (id: string) => ({ id, type: 'artworks', attributes: { mediaType: 'IMAGE', files: [
  { href: `https://img/${id}/1280.jpg`, meta: { width: 1280, height: 1280 } },
  { href: `https://img/${id}/320.jpg`, meta: { width: 320, height: 320 } },
  { href: `https://img/${id}/80.jpg`, meta: { width: 80, height: 80 } },
] } });
const artist = (id: string, name: string) => ({ id, type: 'artists', attributes: { name } });
const album = (id: string, title: string, artistIds: string[], art: string | null) => ({
  id, type: 'albums', attributes: { title, releaseDate: '2017-06-30', numberOfItems: 2 },
  relationships: { artists: { data: artistIds.map((a) => ({ id: a, type: 'artists' })) }, coverArt: { data: art ? [{ id: art, type: 'artworks' }] : [] } },
});
const track = (id: string, title: string, artistIds: string[], albumId: string, extra: Record<string, unknown> = {}) => ({
  id, type: 'tracks', attributes: { title, duration: 'PT3M5S', ...extra },
  relationships: { artists: { data: artistIds.map((a) => ({ id: a, type: 'artists' })) }, albums: { data: [{ id: albumId, type: 'albums' }] } },
});

const catalog = {
  '/tracks': (u: URL) => {
    const ids = u.searchParams.get('filter[id]')!.split(',');
    const all = [track('1', 'Song One', ['a1', 'a2'], 'al1'), track('2', 'Song Two', ['a1'], 'al1', { version: 'Live' })];
    return { data: all.filter((t) => ids.includes(t.id)), included: [artist('a1', 'Ana'), artist('a2', 'Bo'), { id: 'al1', type: 'albums', attributes: { title: 'Record' } }] };
  },
  '/albums': (u: URL) => {
    const ids = u.searchParams.get('filter[id]')!.split(',');
    return { data: [album('al1', 'Record', ['a1'], 'art1'), album('al2', 'Other', ['a2'], null)].filter((a) => ids.includes(a.id)), included: [artist('a1', 'Ana'), artist('a2', 'Bo'), artwork('art1')] };
  },
};

const client = (routes: Record<string, Route>, calls?: string[], token: string | null = 'tok') =>
  new TidalClient({ token: async () => token }, fakeFetch(routes, calls));

describe('TIDAL client', () => {
  it('parses ISO 8601 durations', () => {
    expect(isoDurationSec('PT3M5S')).toBe(185);
    expect(isoDurationSec('PT1H2M')).toBe(3720);
    expect(isoDurationSec('PT59.6S')).toBe(60);
    expect(isoDurationSec('nope')).toBeNull();
    expect(isoDurationSec(12)).toBe(12);
  });

  it('reads the cursor of the next page', () => {
    expect(nextCursor({ data: [], links: { next: '/searchResults/x/relationships/tracks?page[cursor]=abc' } })).toBe('abc');
    expect(nextCursor({ data: [] })).toBeNull();
  });

  it('picks a mid-sized cover', () => {
    expect(pickArtwork(artwork('x') as never)).toBe('https://img/x/320.jpg');
    expect(pickArtwork(undefined)).toBeNull();
  });

  it('searches songs with artists, album and cover', async () => {
    const calls: string[] = [];
    const c = client({
      '/searchResults': (u) => ({ data: [{ id: `sr-${u.searchParams.get('filter[query]')}`, type: 'searchResults' }] }),
      '/relationships/tracks': () => ({ data: [{ id: '1', type: 'tracks' }, { id: '2', type: 'tracks' }], links: { self: '/x', next: '/x?page[cursor]=p2' } }),
      ...catalog,
    }, calls);
    const page = await c.searchSongs('ana song');
    expect(page.next).toBe('p2');
    expect(page.items.map((s) => s.track)).toMatchObject([
      { id: 'tidal:1', providerId: 'tidal', sourceId: '1', kind: 'streaming', title: 'Song One', artist: 'Ana, Bo', album: 'Record', albumArtist: 'Ana', year: 2017, durationSec: 185, hasArtwork: true, format: 'tidal' },
      { id: 'tidal:2', title: 'Song Two (Live)', artist: 'Ana' },
    ]);
    expect(page.items[0].artworkUrl).toBe('https://img/art1/320.jpg');
    expect(calls[0]).toBe('/v2/searchResults?filter%5Bquery%5D=ana+song');
    expect(calls[1]).toContain('/searchResults/sr-ana%20song/relationships/tracks');
    // The next page reuses the search's id.
    await c.searchSongs('ana song', 'p2');
    expect(calls.filter((x) => x.startsWith('/v2/searchResults?')).length).toBe(1);
  });

  it('gets album covers with the songs in one request, or asks for the albums if TIDAL refuses that', async () => {
    const withCovers = {
      '/searchResults': () => ({ data: [{ id: 'sr', type: 'searchResults' }] }),
      '/relationships/tracks': () => ({ data: [{ id: '1', type: 'tracks' }], links: { self: '/x' } }),
      '/tracks': (u: URL) => u.searchParams.get('include')?.includes('albums.coverArt')
        ? { data: [track('1', 'Song One', ['a1'], 'al1')], included: [artist('a1', 'Ana'), album('al1', 'Record', ['a1'], 'art1'), artwork('art1')] }
        : catalog['/tracks'](u),
      '/albums': catalog['/albums'],
    };
    const calls: string[] = [];
    const page = await client(withCovers, calls).searchSongs('x');
    expect(page.items[0].artworkUrl).toBe('https://img/art1/320.jpg');
    expect(calls.some((c) => c.startsWith('/v2/albums'))).toBe(false);
    const refusing = { ...withCovers, '/tracks': (u: URL) => u.searchParams.get('include')?.includes('albums.coverArt') ? { __status: 400 } : catalog['/tracks'](u) };
    const calls2: string[] = [];
    const c2 = client(refusing, calls2);
    expect((await c2.searchSongs('x')).items[0].artworkUrl).toBe('https://img/art1/320.jpg');
    expect(calls2.some((c) => c.startsWith('/v2/albums'))).toBe(true);
  });

  it('searches albums', async () => {
    const c = client({ '/searchResults': () => ({ data: [{ id: 'sr', type: 'searchResults' }] }), '/relationships/albums': () => ({ data: [{ id: 'al1', type: 'albums' }, { id: 'al2', type: 'albums' }], links: { self: '/x' } }), ...catalog });
    const page = await c.searchAlbums('record');
    expect(page.next).toBeNull();
    expect(page.items).toEqual([
      { id: 'al1', title: 'Record', artist: 'Ana', year: 2017, trackCount: 2, artworkUrl: 'https://img/art1/320.jpg' },
      { id: 'al2', title: 'Other', artist: 'Bo', year: 2017, trackCount: 2, artworkUrl: null },
    ]);
  });

  it('lists an album\'s songs in order across pages, with track and disc numbers', async () => {
    const c = client({
      '/albums/al1/relationships/items': (u) => u.searchParams.get('page[cursor]') === 'n'
        ? { data: [{ id: '2', type: 'tracks', meta: { trackNumber: 2, volumeNumber: 1 } }], links: { self: '/x' } }
        : { data: [{ id: '1', type: 'tracks', meta: { trackNumber: 1, volumeNumber: 1 } }, { id: 'v9', type: 'videos', meta: {} }], links: { self: '/x', next: '/x?page[cursor]=n' } },
      ...catalog,
    });
    const songs = await c.albumSongs('al1');
    expect(songs.map((s) => [s.track.title, s.track.trackNo, s.track.discNo, s.track.album])).toEqual([['Song One', 1, 1, 'Record'], ['Song Two (Live)', 2, 1, 'Record']]);
  });

  it('reads the user\'s favourite tracks', async () => {
    const calls: string[] = [];
    const c = client({ '/userCollectionTracks/me/relationships/items': () => ({ data: [{ id: '2', type: 'tracks' }], links: { self: '/x' } }), ...catalog }, calls);
    expect((await c.likedSongs()).map((s) => s.track.id)).toEqual(['tidal:2']);
    expect(decodeURIComponent(calls[0])).toContain('sort=-addedAt');
  });

  it('says plainly when not signed in or refused', async () => {
    await expect(client({}, [], null).searchSongs('x')).rejects.toThrow(/Sign in to TIDAL/);
    const refused = new TidalClient({ token: async () => 't' }, (async () => new Response('{}', { status: 401 })) as typeof fetch);
    await expect(refused.searchSongs('x')).rejects.toBeInstanceOf(TidalError);
    await expect(refused.searchSongs('x')).rejects.toThrow(/sign-in expired/);
  });

  it('checks the shape of a client ID', () => {
    expect(isTidalClientId('  AbC123xyz789  ')).toBe(true);
    expect(isTidalClientId('has space')).toBe(false);
    expect(isTidalClientId('')).toBe(false);
  });
});

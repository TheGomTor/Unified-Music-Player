import { describe, it, expect } from 'vitest';
import { summarizeAlbums, summarizeArtists, sortAlbumTracks, albumArtistOf, browseTrackIds, type BrowseTrack } from '../src/browse';

let n = 0;
const t = (o: Partial<BrowseTrack> & { title: string; artist: string; album: string }): BrowseTrack => ({
  id: `p:${++n}`, providerId: 'p', sourceId: String(n), kind: 'local', durationSec: 100, hasArtwork: false, ...o,
});

const lib = [
  t({ title: 'B2', artist: 'Beta', album: 'Second', trackNo: 2, year: 2001, addedAt: '2024-01-02' }),
  t({ title: 'B1', artist: 'Beta', album: 'Second', trackNo: 1, year: 2001, hasArtwork: true, addedAt: '2024-01-01' }),
  t({ title: 'A1', artist: 'Alpha', album: 'First', trackNo: 1, year: 1999, kind: 'streaming', addedAt: '2023-05-01' }),
  t({ title: 'C1', artist: 'Guest One', albumArtist: 'Various Artists', album: 'Mix', trackNo: 1, addedAt: '2025-01-01' }),
  t({ title: 'C2', artist: 'Guest Two', albumArtist: 'Various Artists', album: 'mix', trackNo: 2, durationSec: null }),
  t({ title: 'Live', artist: 'Béta', album: 'Café Live', year: 2010 }),
  t({ title: 'Rare', artist: 'The Zed', album: 'Z' }),
];

describe('summarizeAlbums', () => {
  it('groups by album artist + album (case/diacritic-insensitive) with totals and a cover', () => {
    const { albums, total } = summarizeAlbums(lib);
    expect(total).toBe(5);
    expect(albums.map((a) => [a.album, a.artist, a.trackCount])).toEqual([
      ['Café Live', 'Béta', 1], ['First', 'Alpha', 1], ['Mix', 'Various Artists', 2], ['Second', 'Beta', 2], ['Z', 'The Zed', 1],
    ]);
    const second = albums.find((a) => a.album === 'Second')!;
    expect(second).toMatchObject({ year: 2001, durationSec: 200, addedAt: '2024-01-02', kinds: ['local'] });
    expect(second.cover.title).toBe('B1'); // has artwork
    expect(albums.find((a) => a.album === 'Mix')!.durationSec).toBe(100);
  });

  it('filters by artist (album or track artist), source and search; sorts by recent; pages', () => {
    expect(summarizeAlbums(lib, { artist: 'BETA' }).albums.map((a) => a.album)).toEqual(['Café Live', 'Second']); // newest year first
    expect(summarizeAlbums(lib, { artist: 'Guest Two' }).albums.map((a) => [a.album, a.artist, a.trackCount])).toEqual([['mix', 'Various Artists', 1]]);
    expect(summarizeAlbums(lib, { source: 'streaming' }).albums.map((a) => a.album)).toEqual(['First']);
    expect(summarizeAlbums(lib, { q: 'cafe' }).albums.map((a) => a.album)).toEqual(['Café Live']);
    expect(summarizeAlbums(lib, { q: 'various mi' }).albums.map((a) => a.album)).toEqual(['Mix']);
    expect(summarizeAlbums(lib, { q: '!!!' }).total).toBe(0);
    expect(summarizeAlbums(lib, { sort: 'recent' }).albums.map((a) => a.album).slice(0, 3)).toEqual(['Mix', 'Second', 'First']);
    expect(summarizeAlbums(lib, { limit: 2, offset: 1 })).toMatchObject({ total: 5, albums: [{ album: 'First' }, { album: 'Mix' }] });
  });
});

describe('summarizeArtists', () => {
  it('lists album artists with counts, ignoring a leading "The" when sorting', () => {
    const { artists } = summarizeArtists(lib);
    expect(artists.map((a) => [a.name, a.albumCount, a.trackCount])).toEqual([
      ['Alpha', 1, 1], ['Beta', 2, 3], ['Various Artists', 1, 2], ['The Zed', 1, 1],
    ]);
    expect(artists[1].cover.title).toBe('B1');
    expect(summarizeArtists(lib, { q: 'zed' }).artists.map((a) => a.name)).toEqual(['The Zed']);
  });
});

describe('helpers', () => {
  it('orders album tracks by disc then track', () => {
    const x = [t({ title: 'x', artist: 'a', album: 'b', discNo: 2, trackNo: 1 }), t({ title: 'y', artist: 'a', album: 'b', trackNo: 3 }), t({ title: 'z', artist: 'a', album: 'b', discNo: 1, trackNo: 1 })];
    expect(sortAlbumTracks(x).map((r) => r.title)).toEqual(['z', 'y', 'x']);
    expect(albumArtistOf({ artist: 'A', albumArtist: '  ' })).toBe('A');
  });

  it('finds the songs of selected albums and artists, or of everything a search shows', () => {
    const mk = (id: string, artist: string, album: string, kind: 'local' | 'streaming' = 'local', albumArtist?: string) =>
      ({ id, providerId: 'p', sourceId: id, kind, title: id, artist, album, albumArtist, durationSec: 1, hasArtwork: false });
    const tracks = [mk('a:1', 'Björk', 'Post'), mk('a:2', 'bjork', 'POST', 'streaming'), mk('a:3', 'Guest', 'Post', 'local', 'Björk'), mk('a:4', 'Abba', 'Gold'), mk('a:5', 'Abba', 'Arrival', 'streaming')];
    const albums = summarizeAlbums(tracks).albums;
    const post = albums.find((a) => a.album === 'Post')!;
    expect(browseTrackIds(tracks, { kind: 'albums', keys: [post.key] }).sort()).toEqual(['a:1', 'a:2', 'a:3']);
    expect(browseTrackIds(tracks, { kind: 'albums', keys: [post.key], source: 'local' }).sort()).toEqual(['a:1', 'a:3']);
    const abba = summarizeArtists(tracks).artists.find((a) => a.name === 'Abba')!;
    expect(browseTrackIds(tracks, { kind: 'artists', keys: [abba.key] }).sort()).toEqual(['a:4', 'a:5']);
    // No keys: whatever the list shows for the search and filter.
    expect(browseTrackIds(tracks, { kind: 'albums', q: 'gol' })).toEqual(['a:4']);
    expect(browseTrackIds(tracks, { kind: 'artists', source: 'streaming' }).sort()).toEqual(['a:2', 'a:5']);
    expect(browseTrackIds(tracks, { kind: 'artists', q: 'bjo' }).sort()).toEqual(['a:1', 'a:2', 'a:3']);
    expect(browseTrackIds(tracks, { kind: 'albums', keys: [] })).toEqual([]);
  });
});

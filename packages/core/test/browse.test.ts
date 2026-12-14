import { describe, it, expect } from 'vitest';
import { summarizeAlbums, summarizeArtists, sortAlbumTracks, albumArtistOf, browseTrackIds, splitArtists, knownArtists, artistsOf, genresOf, summarizeGenres, summarizeYears, browseSongs, type BrowseTrack } from '../src/browse';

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
  it('lists album and song artists with counts, ignoring a leading "The" when sorting', () => {
    const { artists } = summarizeArtists(lib);
    expect(artists.map((a) => [a.name, a.albumCount, a.trackCount])).toEqual([
      ['Alpha', 1, 1], ['Beta', 2, 3], ['Guest One', 1, 1], ['Guest Two', 1, 1], ['Various Artists', 1, 2], ['The Zed', 1, 1],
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

describe('several artists per song', () => {
  it('always splits feat./ft./featuring, ";" and " / "; "&", "," and "/" only when known or with ";"', () => {
    expect(splitArtists('Daft Punk feat. Pharrell Williams')).toEqual(['Daft Punk', 'Pharrell Williams']);
    expect(splitArtists('A ft. B')).toEqual(['A', 'B']);
    expect(splitArtists('A (featuring B & C)')).toEqual(['A', 'B & C']);
    expect(splitArtists('A; B; C')).toEqual(['A', 'B', 'C']);
    expect(splitArtists('A / B')).toEqual(['A', 'B']);
    expect(splitArtists('Simon & Garfunkel')).toEqual(['Simon & Garfunkel']);
    expect(splitArtists('AC/DC')).toEqual(['AC/DC']);
    expect(splitArtists('Simon & Garfunkel', new Set(['simon']))).toEqual(['Simon & Garfunkel']);
    expect(splitArtists('Jay-Z & Beyoncé', new Set(['jay-z', 'beyonce']))).toEqual(['Jay-Z', 'Beyoncé']);
    expect(splitArtists('A & B; C')).toEqual(['A', 'B', 'C']);
    expect(splitArtists('A feat. a')).toEqual(['A']);
  });

  it('counts a song under its album artist and each of its artists', () => {
    const songs = [
      t({ title: 'Get Lucky', artist: 'Daft Punk feat. Pharrell Williams', album: 'RAM' }),
      t({ title: 'Happy', artist: 'Pharrell Williams', album: 'GIRL' }),
      t({ title: 'Crazy', artist: 'Jay-Z & Beyoncé', album: 'X', albumArtist: 'Beyoncé' }),
      t({ title: 'Song', artist: 'Jay-Z', album: 'Y' }),
      t({ title: 'Boxer', artist: 'Simon & Garfunkel', album: 'BOTW' }),
    ];
    const known = knownArtists(songs);
    expect(artistsOf(songs[2], known)).toEqual(['Beyoncé', 'Jay-Z']);
    const names = summarizeArtists(songs).artists.map((a) => [a.name, a.trackCount]);
    expect(names).toEqual([['Beyoncé', 1], ['Daft Punk', 1], ['Jay-Z', 2], ['Pharrell Williams', 2], ['Simon & Garfunkel', 1]]);
    expect(browseSongs(songs, { artist: 'pharrell williams' }).map((s) => s.title)).toEqual(['Happy', 'Get Lucky']);
    expect(summarizeAlbums(songs, { artist: 'Pharrell Williams' }).albums.map((a) => [a.album, a.artist])).toEqual([['GIRL', 'Pharrell Williams'], ['RAM', 'Daft Punk feat. Pharrell Williams']]);
    expect(browseTrackIds(songs, { kind: 'artists', keys: ['jay-z'] }).length).toBe(2);
    // Albums still group by album artist
    expect(summarizeAlbums(songs).albums.find((a) => a.album === 'X')!.artist).toBe('Beyoncé');
  });
});

describe('genres and years', () => {
  const songs = [
    t({ title: 'r1', artist: 'A', album: 'Al1', genre: 'Rock; Pop', year: 1994, hasArtwork: true }),
    t({ title: 'r2', artist: 'A', album: 'Al1', genre: 'rock', year: 1994 }),
    t({ title: 'p1', artist: 'B', album: 'Bl', genre: 'Pop', year: 2003, kind: 'streaming' }),
    t({ title: 'j1', artist: 'C', album: 'Cl', genre: 'Jazz', year: 1999 }),
    t({ title: 'n1', artist: 'D', album: 'Dl' }),
  ];

  it('splits genre tags and counts songs under each genre', () => {
    expect(genresOf({ genre: 'Rock; Pop, rock' })).toEqual(['Rock', 'Pop']);
    const g = summarizeGenres(songs).genres;
    expect(g.map((x) => [x.name, x.trackCount, x.albumCount])).toEqual([['Jazz', 1, 1], ['Pop', 2, 2], ['Rock', 2, 1]]);
    expect(g[2].covers.map((c) => c.title)).toEqual(['r1']);
    expect(summarizeGenres(songs, { source: 'local' }).genres.find((x) => x.name === 'Pop')!.trackCount).toBe(1);
    expect(summarizeGenres(songs, { q: 'ja' }).genres.map((x) => x.name)).toEqual(['Jazz']);
    expect(browseSongs(songs, { genre: 'ROCK' }).map((s) => s.title)).toEqual(['r1', 'r2']);
    expect(summarizeAlbums(songs, { genre: 'pop' }).albums.map((a) => a.album)).toEqual(['Al1', 'Bl']);
  });

  it('groups years by decade, newest first, and filters by a year range', () => {
    const d = summarizeYears(songs).decades;
    expect(d.map((x) => [x.decade, x.trackCount, x.albumCount, x.years.map((y) => y.year)])).toEqual([
      [2000, 1, 1, [2003]], [1990, 3, 2, [1999, 1994]],
    ]);
    expect(browseSongs(songs, { yearFrom: 1990, yearTo: 1999 }).map((s) => s.title)).toEqual(['r1', 'r2', 'j1']);
    expect(summarizeAlbums(songs, { yearFrom: 2000, yearTo: 2009 }).albums.map((a) => a.album)).toEqual(['Bl']);
  });
});

import { describe, expect, it } from 'vitest';
import { matchM3U, m3uFileName, m3uLocation, parseM3U, writeM3U, type Track } from '../src';

const t = (id: string, title: string, artist: string, o: Partial<Track> = {}): Track => {
  const [providerId, sourceId] = id.split(':');
  return { id, providerId, sourceId, kind: providerId === 'local' ? 'local' : 'streaming', title, artist, album: 'Al', durationSec: 200, hasArtwork: false, ...o };
};
const lib = [
  { track: t('local:1', 'Bohemian Rhapsody', 'Queen'), path: '/home/me/Music/Queen/A Night at the Opera/11 Bohemian Rhapsody.mp3' },
  { track: t('local:2', 'Intro', 'Band A'), path: 'Music/Band A/One/01 Intro.flac' },
  { track: t('local:3', 'Intro', 'Band B'), path: 'Music/Band B/Two/01 Intro.flac' },
  { track: t('local:4', 'Café del Mar', 'Énergie') },
  { track: t('spotify:abc123', 'Song', 'S') },
  { track: t('subsonic:77', 'Remote', 'R') },
];

describe('M3U', () => {
  it('parses extended and plain files', () => {
    const p = parseM3U('\uFEFF#EXTM3U\r\n#PLAYLIST:Road trip\n#EXTINF:354,Queen - Bohemian Rhapsody\nQueen\\11 Bohemian Rhapsody.mp3\n\nplain.mp3\n#EXTINF:-1,Just a title\nx.ogg\n');
    expect(p.name).toBe('Road trip');
    expect(p.entries).toEqual([
      { location: 'Queen\\11 Bohemian Rhapsody.mp3', title: 'Bohemian Rhapsody', artist: 'Queen', durationSec: 354 },
      { location: 'plain.mp3', title: null, artist: null, durationSec: null },
      { location: 'x.ogg', title: 'Just a title', artist: null, durationSec: null },
    ]);
  });

  it('matches by id, link, path end, tags and file name', () => {
    const { entries } = parseM3U([
      'tunebridge:subsonic:77',
      'https://open.spotify.com/intl-de/track/abc123?si=x',
      'C:\\Users\\me\\Music\\Queen\\A%20Night%20at%20the%20Opera\\11 Bohemian Rhapsody.mp3',
      '../Band B/Two/01 Intro.flac',
      '#EXTINF:1,energie - cafe del mar', 'somewhere/else.mp3',
      'Queen - Bohemian Rhapsody.mp3',
      'nothing.mp3',
      'https://example.com/x.mp3',
    ].join('\n'));
    const r = matchM3U(entries, lib);
    expect(r.trackIds).toEqual(['subsonic:77', 'spotify:abc123', 'local:1', 'local:3', 'local:4', 'local:1']);
    expect(r.unmatched.map((e) => e.location)).toEqual(['nothing.mp3', 'https://example.com/x.mp3']);
  });

  it('writes files other players read, and back', () => {
    const items = lib.map((c) => ({ track: c.track, location: m3uLocation(c.track, c.path) }));
    const text = writeM3U('Mix\nX', items);
    expect(text.split('\n').slice(0, 4)).toEqual(['#EXTM3U', '#PLAYLIST:Mix X', '#EXTINF:200,Queen - Bohemian Rhapsody', '/home/me/Music/Queen/A Night at the Opera/11 Bohemian Rhapsody.mp3']);
    expect(text).toContain('https://open.spotify.com/track/abc123');
    expect(text).toContain('tunebridge:subsonic:77');
    const again = parseM3U(text);
    expect(again.name).toBe('Mix X');
    expect(matchM3U(again.entries, lib).trackIds).toEqual(lib.map((c) => c.track.id));
    expect(m3uFileName('A/B: C?')).toBe('A_B_ C_.m3u8');
  });
});

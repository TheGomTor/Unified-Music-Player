import { describe, expect, it } from 'vitest';
import { cleanListenHistory, formatListeningTime, listeningStats, makeListenRecord, yearRecap, LISTEN_HISTORY_MAX, type ListenRecord, type Track } from '../src';

const DAY = 86_400_000;
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();
const rec = (id: string, when: number, artist = 'A', album: string | null = 'Al', seconds = 200, title = `Song ${id}`): ListenRecord =>
  ({ trackId: id, at: when, seconds, title, artist, album });

const track = (id: string, o: Partial<Track> = {}): Track => ({
  id, providerId: 'local', sourceId: id, kind: 'local', title: `Song ${id}`, artist: 'A', album: 'Al', albumArtist: null,
  trackNo: null, discNo: null, year: null, genre: null, durationSec: 200, format: 'mp3', hasArtwork: false, ...o,
} as Track);

describe('listening stats', () => {
  const now = at(2026, 12, 14);
  const lib = new Map<string, Track>([
    ['l:1', track('l:1', { artist: 'Daft Punk feat. Pharrell', album: 'RAM', albumArtist: 'Daft Punk', genre: 'Electronic; Funk' })],
    ['l:2', track('l:2', { artist: 'Adele', album: '25', genre: 'Pop' })],
  ]);
  const lookup = (id: string) => lib.get(id);
  const history = [
    rec('l:1', now - 2 * DAY), rec('l:1', now - 3 * DAY), rec('l:1', now - 40 * DAY),
    rec('l:2', now - 1 * DAY), rec('l:2', now - 400 * DAY),
    rec('gone:9', now - 5 * DAY, 'Removed Band', 'Old', 100, 'Gone song'),
  ];

  it('counts plays and time for the period, top songs first', () => {
    const s = listeningStats(history, 'week', lookup, now);
    expect(s.plays).toBe(4);
    expect(s.seconds).toBe(700);
    expect(s.topSongs.map((x) => x.trackId)).toEqual(['l:1', 'l:2', 'gone:9']);
    expect(s.topSongs[0].plays).toBe(2);
    expect(s.topSongs[2].track).toBeNull();
    expect(s.topSongs[2].title).toBe('Gone song');
    expect(listeningStats(history, 'month', lookup, now).plays).toBe(4);
    expect(listeningStats(history, 'all', lookup, now).plays).toBe(6);
    expect(listeningStats(history, 'year', lookup, now).plays).toBe(5);
  });

  it('counts a song under each of its artists, its album and each genre', () => {
    const s = listeningStats(history, 'week', lookup, now);
    expect(s.topArtists.map((a) => a.name)).toEqual(['Daft Punk', 'Pharrell', 'Adele', 'Removed Band']);
    expect(s.topAlbums[0]).toMatchObject({ album: 'RAM', artist: 'Daft Punk', plays: 2 });
    expect(s.topGenres.map((g) => [g.name, g.plays])).toEqual([['Electronic', 2], ['Funk', 2], ['Pop', 1]]);
    expect(s.artists).toBe(4);
    expect(s.years).toEqual([2026, 2025]);
    expect(listeningStats([rec('u', now, 'Unknown Artist')], 'week', () => null, now).topArtists).toEqual([]);
  });

  it('recaps a year: busiest day, top month and artists new that year', () => {
    const h = [
      rec('l:2', at(2025, 6, 1)),
      rec('l:1', at(2026, 3, 7, 9)), rec('l:1', at(2026, 3, 7, 10)), rec('l:2', at(2026, 3, 7, 11)),
      rec('l:2', at(2026, 8, 2)),
    ];
    const r = yearRecap(h, 2026, lookup)!;
    expect(r.plays).toBe(4);
    expect(r.busiestDay).toEqual({ date: '2026-03-07', plays: 3, seconds: 600 });
    expect(r.topMonth).toMatchObject({ month: 2, plays: 3 });
    expect(r.topGenre?.name).toBe('Electronic'); // tied with Pop; heard first
    expect(r.newArtists?.top.map((a) => a.name)).toEqual(['Daft Punk', 'Pharrell']);
    expect(r.newArtists?.count).toBe(2);
    // No history before 2025: nothing counts as "new".
    expect(yearRecap(h, 2025, lookup)!.newArtists).toBeNull();
    expect(yearRecap(h, 2024, lookup)).toBeNull();
  });

  it('makes and cleans records', () => {
    expect(makeListenRecord('y:1', { startedAt: 5000, title: ' Hi ', artist: '', album: null, durationSec: null }, null, 42))
      .toEqual({ trackId: 'y:1', at: 5000, seconds: 42, title: 'Hi', artist: 'Unknown artist', album: null });
    expect(makeListenRecord('l:1', { startedAt: 1 }, track('l:1'))).toMatchObject({ title: 'Song l:1', seconds: 200, album: 'Al' });
    expect(makeListenRecord('x', {}, null)).toBeNull();
    const many = Array.from({ length: LISTEN_HISTORY_MAX + 5 }, (_, i) => rec('a', i + 1));
    const clean = cleanListenHistory([{ junk: true }, ...many.reverse()]);
    expect(clean.length).toBe(LISTEN_HISTORY_MAX);
    expect(clean[0].at).toBe(6);
  });

  it('formats listening time', () => {
    expect(formatListeningTime(59)).toBe('1 min');
    expect(formatListeningTime(3600)).toBe('1 h');
    expect(formatListeningTime(12_300)).toBe('3 h 25 min');
    expect(formatListeningTime(3600 * 1234)).toBe('1,234 h');
  });
});

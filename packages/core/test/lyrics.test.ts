import { describe, it, expect } from 'vitest';
import { parseLyrics, activeLyricLine, lyricsQuery, fetchLrclib, lyricsCacheFresh, LYRICS_RETRY_MS } from '../src/lyrics';

describe('parseLyrics', () => {
  it('reads LRC with metadata, several stamps per line, offsets and word stamps', () => {
    const l = parseLyrics('[ti:Song]\n[ar:Someone]\n[offset:+500]\n[00:12.50]First\n[00:20.00][01:00.00]Chorus\n[00:30]<00:30.10>Word <00:31.00>stamps\n', 'lrc')!;
    expect(l.synced).toBe(true);
    expect(l.lines.map((x) => [x.time, x.text])).toEqual([[12, 'First'], [19.5, 'Chorus'], [29.5, 'Word stamps'], [59.5, 'Chorus']]);
  });
  it('reads plain lyrics and trims blank lines', () => {
    const l = parseLyrics('\n\nLine one\nLine two\n\n\nVerse two\n\n', 'file')!;
    expect(l.synced).toBe(false);
    expect(l.lines.map((x) => x.text)).toEqual(['Line one', 'Line two', '', 'Verse two']);
  });
  it('returns null for empty text', () => {
    expect(parseLyrics('  \n ', 'file')).toBeNull();
    expect(parseLyrics(null, 'file')).toBeNull();
  });
  it('finds the active line', () => {
    const lines = [{ time: 5, text: 'a' }, { time: 10, text: 'b' }, { time: 20, text: 'c' }];
    expect(activeLyricLine(lines, 1)).toBe(-1);
    expect(activeLyricLine(lines, 10)).toBe(1);
    expect(activeLyricLine(lines, 99)).toBe(2);
  });
});

describe('lyricsQuery', () => {
  it('cleans YouTube-style titles', () => {
    expect(lyricsQuery({ title: 'Queen – Bohemian Rhapsody (Official Video Remastered)', artist: 'Queen Official' })).toMatchObject({ title: 'Bohemian Rhapsody', artist: 'Queen' });
    expect(lyricsQuery({ title: 'Song Name [Official Music Video]', artist: 'Band - Topic' })).toMatchObject({ title: 'Song Name', artist: 'Band' });
    expect(lyricsQuery({ title: 'Hey Jude - Remastered 2015', artist: 'The Beatles' })).toMatchObject({ title: 'Hey Jude', artist: 'The Beatles' });
    expect(lyricsQuery({ title: 'Track (feat. Someone)', artist: 'A' }).title).toBe('Track');
  });
  it('keeps a dash in a real title when it does not start with the artist', () => {
    expect(lyricsQuery({ title: 'Love - Live at Wembley', artist: 'Other' }).title).toBe('Love - Live at Wembley');
  });
});

describe('fetchLrclib', () => {
  const fake = (routes: Record<string, unknown>) => {
    const calls: string[] = [];
    const fn = (async (url: string) => {
      calls.push(url);
      const path = new URL(url).pathname;
      const body = routes[path];
      if (body === undefined) return new Response('', { status: 404 });
      if (typeof body === 'number') return new Response('', { status: body });
      return new Response(JSON.stringify(body), { status: 200 });
    }) as unknown as typeof fetch;
    return { fn, calls };
  };
  const song = { title: 'Song', artist: 'Artist', album: 'Album', durationSec: 200.4 };

  it('uses the exact match when it exists (synced preferred)', async () => {
    const { fn, calls } = fake({ '/api/get': { syncedLyrics: '[00:01.00]Hi', plainLyrics: 'Hi' } });
    const l = await fetchLrclib(song, fn);
    expect(l).toMatchObject({ synced: true, source: 'lrclib', lines: [{ time: 1, text: 'Hi' }] });
    expect(calls[0]).toContain('duration=200');
  });
  it('falls back to a search, keeping results close to the length', async () => {
    const { fn } = fake({ '/api/search': [
      { duration: 300, syncedLyrics: '[00:01.00]Wrong' },
      { duration: 199, plainLyrics: 'Plain one' },
      { duration: 201, syncedLyrics: '[00:02.00]Right' },
    ] });
    const l = await fetchLrclib({ ...song, album: null }, fn);
    expect(l?.lines[0].text).toBe('Right');
  });
  it('reports instrumentals, null when nothing fits, and throws on server errors', async () => {
    expect(await fetchLrclib(song, fake({ '/api/get': { instrumental: true } }).fn)).toMatchObject({ instrumental: true, lines: [] });
    expect(await fetchLrclib(song, fake({ '/api/search': [{ duration: 500, plainLyrics: 'x' }] }).fn)).toBeNull();
    await expect(fetchLrclib(song, fake({ '/api/get': 500 }).fn)).rejects.toThrow('500');
  });
});

describe('lyrics cache', () => {
  it('keeps found lyrics, retries "not found" after a while', () => {
    const now = Date.parse('2026-06-01T00:00:00Z');
    expect(lyricsCacheFresh({ at: '2020-01-01T00:00:00Z', lyrics: { synced: false, lines: [], source: 'file' } }, now)).toBe(true);
    expect(lyricsCacheFresh({ at: new Date(now - 1000).toISOString(), lyrics: null }, now)).toBe(true);
    expect(lyricsCacheFresh({ at: new Date(now - LYRICS_RETRY_MS - 1).toISOString(), lyrics: null }, now)).toBe(false);
    expect(lyricsCacheFresh(null, now)).toBe(false);
  });
});

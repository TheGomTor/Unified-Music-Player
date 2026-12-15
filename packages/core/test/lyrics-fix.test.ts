import { describe, it, expect } from 'vitest';
import {
  sha256Hex, sha256, applyLyricsFix, cleanLyricsPick, cleanLyricsOffset, searchLrclib, publishLrclib,
  lrclibNonceValid, activeLyricLineAt, parseLyrics,
} from '../src';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('sha256', () => {
  it('matches known vectors', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'))
      .toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
    expect(sha256Hex('a'.repeat(1000))).toBe('41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3');
  });
});

describe('lyrics fixes', () => {
  const found = { lyrics: parseLyrics('Wrong words', 'lrclib'), status: 'found' as const };

  it('a pick replaces what was found; no pick keeps it', () => {
    const a = applyLyricsFix(found, { pick: { source: 'mine', text: '[00:01.00]Right words', at: 'x' } });
    expect(a).toMatchObject({ status: 'found', picked: true, lyrics: { synced: true, source: 'mine', lines: [{ text: 'Right words' }] } });
    expect(applyLyricsFix(found, null).lyrics?.lines[0].text).toBe('Wrong words');
    expect(applyLyricsFix(found, { pick: { source: 'lrclib', text: '', instrumental: true, at: 'x' } }).lyrics).toMatchObject({ instrumental: true });
  });

  it('checks picks and offsets from outside', () => {
    expect(cleanLyricsPick({ source: 'mine', text: '  ' })).toBeNull();
    expect(cleanLyricsPick({ source: 'other', text: 'x' })).toBeNull();
    expect(cleanLyricsPick({ source: 'lrclib', text: 'Hi', lrclibId: 7, extra: 1 })).toEqual({ source: 'lrclib', text: 'Hi', lrclibId: 7 });
    expect(cleanLyricsOffset(99)).toBe(30);
    expect(cleanLyricsOffset(1.234)).toBe(1.2);
    expect(cleanLyricsOffset(NaN)).toBe(0);
  });

  it('an offset moves synced lines earlier', () => {
    const lines = parseLyrics('[00:10.00]A\n[00:20.00]B', 'mine')!.lines;
    expect(activeLyricLineAt(lines, 19, 0)).toBe(0);
    expect(activeLyricLineAt(lines, 19, 1.5)).toBe(1);
  });
});

describe('searchLrclib', () => {
  it('puts the closest length first, then synced, and skips empty results', async () => {
    let url = '';
    const fetchFn = (async (u: string) => {
      url = u;
      return json([
        { id: 1, trackName: 'Song', artistName: 'Band', duration: 250, plainLyrics: 'far' },
        { id: 2, trackName: 'Song', artistName: 'Band', duration: 181, plainLyrics: 'close plain' },
        { id: 3, trackName: 'Song', artistName: 'Band', duration: 182, syncedLyrics: '[00:01.00]close synced', plainLyrics: 'x' },
        { id: 4, trackName: 'Song', artistName: 'Band', duration: 180 },
        { id: 5, trackName: 'Song', artistName: 'Band', duration: 180, instrumental: true },
      ]);
    }) as unknown as typeof fetch;
    const r = await searchLrclib({ title: 'Song', artist: 'Band', durationSec: 180 }, fetchFn, 'http://l');
    expect(url).toBe('http://l/api/search?track_name=Song&artist_name=Band');
    expect(r.map((c) => c.id)).toEqual([5, 2, 3, 1]);
    expect(r[2]).toMatchObject({ synced: true, text: '[00:01.00]close synced' });
    expect(r[0]).toMatchObject({ instrumental: true, text: '' });
  });

  it('searches the title alone when there is no artist', async () => {
    let url = '';
    await searchLrclib({ title: 'Song', artist: '' }, (async (u: string) => { url = u; return json([]); }) as unknown as typeof fetch, 'http://l');
    expect(url).toBe('http://l/api/search?q=Song');
  });
});

describe('publishLrclib', () => {
  it('solves the challenge and sends the song with its lyrics', async () => {
    const target = '0f' + 'ff'.repeat(31); // about one in 16 hashes is under this
    const sent: { url: string; init?: RequestInit }[] = [];
    const fetchFn = (async (url: string, init?: RequestInit) => {
      sent.push({ url, init });
      return url.endsWith('/api/request-challenge') ? json({ prefix: 'pre', target }) : json({}, 201);
    }) as unknown as typeof fetch;
    const lyrics = parseLyrics('[00:01.50]Hello\n[01:02.00]World', 'mine')!;
    await publishLrclib({ title: 'Song', artist: 'Band', album: 'LP', durationSec: 180.4 }, lyrics, { fetch: fetchFn, hash: sha256, base: 'http://l' });
    expect(sent.map((s) => s.url)).toEqual(['http://l/api/request-challenge', 'http://l/api/publish']);
    const headers = sent[1].init!.headers as Record<string, string>;
    const [prefix, nonce] = headers['X-Publish-Token'].split(':');
    const t = new Uint8Array(target.match(/../g)!.map((h) => parseInt(h, 16)));
    expect(prefix).toBe('pre');
    expect(lrclibNonceValid(prefix, nonce, t, sha256)).toBe(true);
    const body = JSON.parse(String(sent[1].init!.body));
    expect(body).toMatchObject({ trackName: 'Song', artistName: 'Band', albumName: 'LP', duration: 180, plainLyrics: 'Hello\nWorld' });
    expect(body.syncedLyrics.split('\n')[0]).toMatch(/^\[00:01\.50\] ?Hello$/);
    expect(body.syncedLyrics).toMatch(/\[01:02\.00\] ?World/);
  });

  it('needs a title, artist and length', async () => {
    const lyrics = parseLyrics('Hello', 'mine')!;
    await expect(publishLrclib({ title: 'Song', artist: 'Band', durationSec: null }, lyrics, { fetch: fetch, hash: sha256 })).rejects.toThrow(/length/);
  });
});

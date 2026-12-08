import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { openDatabase } from '../src/db';
import { LibraryRepository } from '../src/library/repository';
import { LocalFileProvider } from '../src/providers/local';
import { MockStreamingProvider, MOCK_CATALOG, synthesizeWav } from '../src/providers/mock';
import { SubsonicProvider } from '../src/providers/subsonic';
import { ProviderRegistry } from '../src/providers/registry';
import { ProviderError } from '../src/providers/types';
import { fixtureLibrary } from './helpers';
import { startFakeSubsonic, makeSongs } from './fake-subsonic';

const newRepo = () => new LibraryRepository(openDatabase(':memory:'));

describe('LocalFileProvider', () => {
  it('refreshes via the scanner and resolves file streams with correct mime types', async () => {
    const repo = newRepo();
    const root = fixtureLibrary();
    const p = new LocalFileProvider(root, repo);
    expect((await p.status()).available).toBe(true);
    const r = await p.refresh(repo);
    expect(r).toMatchObject({ providerId: 'local', added: 5, total: 5, removed: 0 });

    const mimes: Record<string, string> = {};
    for (const t of repo.query({ source: 'local' }).tracks) {
      const s = await p.resolveStream(t.sourceId);
      expect(s.type).toBe('file');
      if (s.type === 'file') { expect(fs.existsSync(s.path)).toBe(true); mimes[t.format!] = s.mimeType; }
    }
    expect(mimes).toEqual({ mp3: 'audio/mpeg', flac: 'audio/flac', ogg: 'audio/ogg', wav: 'audio/wav', m4a: 'audio/mp4' });
  });

  it('returns embedded artwork and null when there is none', async () => {
    const repo = newRepo();
    const p = new LocalFileProvider(fixtureLibrary(), repo);
    await p.refresh(repo);
    const withArt = repo.query({ q: 'neon' }).tracks[0];
    const noArt = repo.query({ q: 'field' }).tracks[0];
    expect((await p.getArtwork(withArt.sourceId))?.mime).toBe('image/png');
    expect(await p.getArtwork(noArt.sourceId)).toBeNull();
  });

  it('404s for unknown tracks and files deleted since the last scan', async () => {
    const repo = newRepo();
    const root = fixtureLibrary();
    const p = new LocalFileProvider(root, repo);
    await p.refresh(repo);
    await expect(p.resolveStream('nope')).rejects.toMatchObject({ statusCode: 404 });
    const t = repo.query({ q: 'coastline' }).tracks[0];
    fs.rmSync(path.join(root, 'Aurora Lane/Night Drive/02 - Coastline.flac'));
    await expect(p.resolveStream(t.sourceId)).rejects.toThrow(/rescan/);
  });

  it('refuses to serve indexed paths outside the music root', async () => {
    const repo = newRepo();
    repo.upsertMany([{ providerId: 'local', sourceId: 'evil', kind: 'local', title: 'x', artist: 'x', album: 'x', durationSec: 1, path: '/etc/passwd' }], 1);
    const p = new LocalFileProvider(fixtureLibrary(), repo);
    await expect(p.resolveStream('evil')).rejects.toMatchObject({ statusCode: 403 });
  });

  it('reports unavailable when MUSIC_DIR is missing', async () => {
    const p = new LocalFileProvider('/definitely/not/here', newRepo());
    expect(await p.status()).toMatchObject({ available: false });
  });
});

describe('MockStreamingProvider', () => {
  it('syncs its catalog as streaming tracks and prunes on resync', async () => {
    const repo = newRepo();
    const p = new MockStreamingProvider();
    const r = await p.refresh(repo);
    expect(r).toMatchObject({ total: MOCK_CATALOG.length, added: MOCK_CATALOG.length, removed: 0 });
    const tracks = repo.query({ source: 'streaming' }).tracks;
    expect(tracks).toHaveLength(MOCK_CATALOG.length);
    expect(tracks.every((t) => t.providerId === 'mock' && t.hasArtwork)).toBe(true);

    const smaller = new MockStreamingProvider({ catalog: MOCK_CATALOG.slice(0, 2) });
    const r2 = await smaller.refresh(repo);
    expect(r2).toMatchObject({ total: 2, removed: MOCK_CATALOG.length - 2, updated: 2, added: 0 });
  });

  it('streams a valid, deterministic WAV of the advertised duration', async () => {
    const p = new MockStreamingProvider();
    const def = MOCK_CATALOG[0];
    const s = await p.resolveStream(def.sourceId);
    expect(s.type).toBe('buffer');
    if (s.type !== 'buffer') return;
    expect(s.mimeType).toBe('audio/wav');
    expect(s.data.subarray(0, 4).toString()).toBe('RIFF');
    expect(s.data.subarray(8, 12).toString()).toBe('WAVE');
    const sampleRate = s.data.readUInt32LE(24);
    const dataBytes = s.data.readUInt32LE(40);
    expect(dataBytes / 2 / sampleRate).toBeCloseTo(def.durationSec, 2);
    const a = crypto.createHash('md5').update(synthesizeWav('x', 1)).digest('hex');
    const b = crypto.createHash('md5').update(synthesizeWav('x', 1)).digest('hex');
    expect(a).toBe(b);
  });

  it('serves SVG artwork and escapes text', async () => {
    const art = await new MockStreamingProvider({ catalog: [{ ...MOCK_CATALOG[0], album: '<script>' }] }).getArtwork(MOCK_CATALOG[0].sourceId);
    const svg = Buffer.from(art!.data).toString();
    expect(art!.mime).toBe('image/svg+xml');
    expect(svg).toContain('&lt;script&gt;');
    expect(svg).not.toContain('<script>');
  });

  it('simulates outages', async () => {
    const p = new MockStreamingProvider();
    p.online = false;
    expect((await p.status()).available).toBe(false);
    await expect(p.resolveStream(MOCK_CATALOG[0].sourceId)).rejects.toMatchObject({ statusCode: 503 });
    await expect(p.resolveStream('nope')).rejects.toBeInstanceOf(ProviderError);
  });
});

describe('SubsonicProvider', () => {
  let fake: Awaited<ReturnType<typeof startFakeSubsonic>>;
  let p: SubsonicProvider;
  beforeEach(async () => {
    fake = await startFakeSubsonic();
    p = new SubsonicProvider({ url: fake.url, user: fake.user, password: fake.password, pageSize: 3 });
  });
  afterEach(() => fake.close());

  it('uses salted token auth and never sends the password', async () => {
    const u = new URL(p.buildUrl('ping', {}, 'abc'));
    expect(u.searchParams.get('t')).toBe(crypto.createHash('md5').update(fake.password + 'abc').digest('hex'));
    expect(u.searchParams.get('s')).toBe('abc');
    expect(u.searchParams.has('p')).toBe(false);
    expect(u.toString()).not.toContain(fake.password);
    const s1 = new URL(p.buildUrl('ping')).searchParams.get('s');
    const s2 = new URL(p.buildUrl('ping')).searchParams.get('s');
    expect(s1).not.toBe(s2);
  });

  it('reports status from ping, including bad credentials and unreachable servers', async () => {
    expect(await p.status()).toMatchObject({ available: true });
    const bad = new SubsonicProvider({ url: fake.url, user: fake.user, password: 'wrong' });
    expect(await bad.status()).toMatchObject({ available: false, message: expect.stringMatching(/40/) });
    const down = new SubsonicProvider({ url: 'http://127.0.0.1:1', user: 'a', password: 'b', timeoutMs: 1000 });
    expect(await down.status()).toMatchObject({ available: false, message: expect.stringMatching(/unreachable/) });
  });

  it('syncs the full catalog with pagination via search3', async () => {
    const repo = newRepo();
    const r = await p.refresh(repo);
    expect(r).toMatchObject({ total: 7, added: 7, errors: [] });
    expect(fake.state.requests.filter((u) => u.pathname.includes('search3'))).toHaveLength(3);
    const t = repo.getTrack('subsonic:song-1')!;
    expect(t).toMatchObject({ kind: 'streaming', title: 'Remote Song 1', artist: 'Aurora Lane', album: 'Remote Album 1', trackNo: 1, durationSec: 180, format: 'flac', hasArtwork: true });
    expect(repo.query({ q: 'remote song 7' }).tracks[0].id).toBe('subsonic:song-7');
  });

  it('falls back to album walking when empty search is unsupported', async () => {
    fake.state.emptySearchSupported = false;
    const repo = newRepo();
    const r = await p.refresh(repo);
    expect(r.total).toBe(7);
    expect(fake.state.requests.some((u) => u.pathname.includes('getAlbum'))).toBe(true);
  });

  it('prunes songs removed on the server and keeps the catalog if sync fails', async () => {
    const repo = newRepo();
    await p.refresh(repo);
    fake.state.songs = makeSongs(4);
    expect(await p.refresh(repo)).toMatchObject({ total: 4, removed: 3 });
    const broken = new SubsonicProvider({ url: fake.url, user: fake.user, password: 'wrong', pageSize: 3 });
    fake.state.emptySearchSupported = false; // force the fallback path, which then hits the auth error
    const r = await broken.refresh(repo);
    expect(r.errors[0]).toMatch(/40/);
    expect(repo.stats().byProvider.subsonic).toBe(4);
  });

  it('resolves proxied stream URLs, optionally transcoded, that the server honours with Range', async () => {
    const s = await p.resolveStream('song-2');
    expect(s.type).toBe('remote');
    if (s.type !== 'remote') return;
    const res = await fetch(s.url, { headers: { range: 'bytes=10-19' } });
    expect(res.status).toBe(206);
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);

    const tp = new SubsonicProvider({ url: fake.url, user: fake.user, password: fake.password, transcodeFormat: 'mp3', maxBitRate: 192 });
    const ts = await tp.resolveStream('song-2');
    if (ts.type !== 'remote') throw new Error();
    expect(ts.mimeType).toBe('audio/mpeg');
    expect(new URL(ts.url).searchParams.get('format')).toBe('mp3');
    expect(new URL(ts.url).searchParams.get('maxBitRate')).toBe('192');
  });

  it('fetches cover art and returns null for Subsonic error payloads', async () => {
    expect((await p.getArtwork('song-1', { artworkRef: 'al-1' }))?.mime).toBe('image/png');
    expect(await p.getArtwork('x', { artworkRef: 'missing' })).toBeNull();
  });
});

describe('ProviderRegistry', () => {
  it('lists providers with status and rejects duplicate ids', async () => {
    const reg = new ProviderRegistry().register(new MockStreamingProvider()).register(new LocalFileProvider('/nope', newRepo()));
    expect(() => reg.register(new MockStreamingProvider())).toThrow(/already/);
    const info = await reg.info();
    expect(info.map((i) => [i.id, i.kind, i.available])).toEqual([['mock', 'streaming', true], ['local', 'local', false]]);
  });
});

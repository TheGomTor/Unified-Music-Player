import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import { buildApp, createContext, type AppContext } from '../src/app';
import { loadConfig } from '../src/config';
import { openDatabase } from '../src/db';
import { parseRange } from '../src/http-range';
import { ProviderRegistry } from '../src/providers/registry';
import { LocalFileProvider } from '../src/providers/local';
import { MockStreamingProvider, MOCK_CATALOG } from '../src/providers/mock';
import { SubsonicProvider } from '../src/providers/subsonic';
import { LibraryRepository } from '../src/library/repository';
import { fixtureLibrary } from './helpers';
import { startFakeSubsonic } from './fake-subsonic';

let app: FastifyInstance;
let ctx: AppContext;
let fake: Awaited<ReturnType<typeof startFakeSubsonic>>;
let mock: MockStreamingProvider;
const enc = encodeURIComponent;

beforeAll(async () => {
  fake = await startFakeSubsonic();
  const config = loadConfig({ MUSIC_DIR: fixtureLibrary(), DB_PATH: ':memory:', WEB_DIST: '' });
  const db = openDatabase(':memory:');
  const lib = new LibraryRepository(db);
  mock = new MockStreamingProvider();
  const providers = new ProviderRegistry()
    .register(new LocalFileProvider(config.musicDir, lib))
    .register(mock)
    .register(new SubsonicProvider({ url: fake.url, user: fake.user, password: fake.password }));
  ctx = createContext(config, db, { providers });
  app = await buildApp(config, ctx);
});
afterAll(async () => { await app.close(); await fake.close(); });

const json = async (method: string, url: string, payload?: object) => {
  const r = await app.inject({ method: method as any, url, payload });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
};

describe('library API', () => {
  it('refreshes all providers into one library', async () => {
    const { status, body } = await json('POST', '/api/library/refresh');
    expect(status).toBe(200);
    const totals = Object.fromEntries(body.results.map((r: any) => [r.providerId, r.total]));
    expect(totals).toEqual({ local: 5, mock: MOCK_CATALOG.length, subsonic: 7 });
  });

  it('lists providers with availability and stats', async () => {
    const { body } = await json('GET', '/api/providers');
    expect(body.providers.map((p: any) => [p.id, p.kind, p.available])).toEqual([
      ['local', 'local', true], ['mock', 'streaming', true], ['subsonic', 'streaming', true],
    ]);
    expect(body.stats).toMatchObject({ total: 5 + MOCK_CATALOG.length + 7, local: 5, streaming: MOCK_CATALOG.length + 7 });
    expect(JSON.stringify(body)).not.toContain(fake.password);
  });

  it('filters by source and searches across sources', async () => {
    expect((await json('GET', '/api/tracks?source=local')).body.total).toBe(5);
    expect((await json('GET', '/api/tracks?source=streaming')).body.total).toBe(MOCK_CATALOG.length + 7);
    const hits = (await json('GET', '/api/tracks?q=aurora')).body.tracks;
    expect(new Set(hits.map((t: any) => t.providerId))).toEqual(new Set(['local', 'mock', 'subsonic']));
    expect((await json('GET', '/api/tracks?source=bogus')).body.total).toBe(5 + MOCK_CATALOG.length + 7);
    expect((await json('GET', '/api/tracks?provider=subsonic&limit=2')).body.tracks).toHaveLength(2);
  });

  it('browses albums and artists, and an album\'s songs', async () => {
    const albums = (await json('GET', '/api/albums?limit=500')).body;
    expect(albums.total).toBeGreaterThan(3);
    const a = albums.albums[0];
    expect(a).toMatchObject({ album: expect.any(String), artist: expect.any(String), trackCount: expect.any(Number), cover: { id: expect.any(String) } });
    const songs = (await json('GET', `/api/tracks?album=${enc(a.album)}&albumArtist=${enc(a.artist)}`)).body;
    expect(songs.total).toBe(a.trackCount);
    expect((await json('GET', '/api/albums?sort=recent&limit=2')).body.albums).toHaveLength(2);
    expect((await json('GET', `/api/albums?artist=${enc(a.artist)}`)).body.albums.map((x: any) => x.album)).toContain(a.album);
    const artists = (await json('GET', '/api/artists')).body;
    expect(artists.artists.map((x: any) => x.name)).toContain(a.artist);
    expect((await json('GET', '/api/artists?q=zzzzzz')).body).toEqual({ artists: [], total: 0 });
    expect(JSON.stringify(albums)).not.toMatch(/artworkRef|"path"/);
  });

  it('browses folders and hides switched-off folders from every read', async () => {
    const top = (await json('GET', '/api/folders')).body;
    expect(top.totalTracks).toBe(5);
    const all = (await json('GET', '/api/folders/all')).body;
    expect(all.folders.reduce((n: number, f: any) => n + f.trackCount, 0)).toBe(5);
    const target = all.folders.find((f: any) => f.path) ?? null;
    expect(target).not.toBeNull();
    const inIt = (await json('GET', `/api/folders/tracks?path=${enc(target.path)}`)).body.tracks.length;
    expect(inIt).toBeGreaterThanOrEqual(target.trackCount);
    expect((await json('PUT', '/api/folders/excluded', { path: '', excluded: true })).status).toBe(400);
    expect((await json('PUT', '/api/folders/excluded', { path: target.path, excluded: true })).body.excluded).toEqual([target.path]);
    expect((await json('GET', '/api/tracks?source=local')).body.total).toBe(5 - inIt);
    expect((await json('GET', '/api/folders/all')).body.folders.find((f: any) => f.path === target.path).excluded).toBe(true);
    expect((await json('PUT', '/api/folders/excluded', { path: target.path, excluded: false })).body.excluded).toEqual([]);
    expect((await json('GET', '/api/tracks?source=local')).body.total).toBe(5);
    expect(JSON.stringify(top)).not.toMatch(/"path":"\//);
  });

  it('browses genres, years and an artist\'s / genre\'s / year\'s songs', async () => {
    const all = (await json('GET', '/api/tracks?limit=1000')).body.tracks as any[];
    const { genres } = (await json('GET', '/api/genres')).body;
    const tagged = all.filter((t) => t.genre);
    expect(genres.length > 0).toBe(tagged.length > 0);
    if (genres.length) {
      const g = genres[0];
      const songs = (await json('GET', `/api/browse/songs?genre=${enc(g.name)}`)).body.tracks;
      expect(songs).toHaveLength(g.trackCount);
      expect((await json('GET', `/api/albums?genre=${enc(g.name)}`)).body.total).toBe(g.albumCount);
    }
    const { decades } = (await json('GET', '/api/years')).body;
    expect(decades.reduce((n: number, d: any) => n + d.trackCount, 0)).toBe(all.filter((t) => t.year).length);
    if (decades.length) {
      const y = decades[0].years[0];
      expect((await json('GET', `/api/browse/songs?yearFrom=${y.year}&yearTo=${y.year}`)).body.tracks).toHaveLength(y.trackCount);
    }
    expect((await json('GET', '/api/browse/songs?yearFrom=abc')).body.tracks).toHaveLength(all.length);
    const artist = all[0].albumArtist || all[0].artist;
    expect((await json('GET', `/api/browse/songs?artist=${enc(artist)}`)).body.tracks.map((t: any) => t.id)).toContain(all[0].id);
  });

  it('lists the songs of selected albums/artists, or of everything a search shows', async () => {
    const albums = (await json('GET', '/api/albums?limit=1000')).body.albums;
    const one = albums[0];
    const ids = (await json('POST', '/api/library/browse-ids', { kind: 'albums', keys: [one.key] })).body.trackIds;
    expect(ids).toHaveLength(one.trackCount);
    const streaming = (await json('GET', '/api/artists?source=streaming&limit=1000')).body.artists;
    const all = (await json('POST', '/api/library/browse-ids', { kind: 'artists', source: 'streaming' })).body.trackIds;
    expect(all).toHaveLength(streaming.reduce((n: number, a: any) => n + a.trackCount, 0));
    expect((await json('POST', '/api/library/browse-ids', { kind: 'songs' })).status).toBe(400);
    expect((await json('POST', '/api/library/browse-ids', { kind: 'albums', keys: 'x' })).status).toBe(400);
  });

  it('validates track ids', async () => {
    expect((await json('GET', '/api/tracks/garbage')).status).toBe(400);
    expect((await json('GET', `/api/tracks/${enc('local:nope')}`)).status).toBe(404);
  });
});

describe('stream API', () => {
  const firstId = async (q: string) => (await json('GET', `/api/tracks?${q}`)).body.tracks[0].id as string;

  it('serves local files with full and ranged responses', async () => {
    const id = await firstId('q=neon&provider=local');
    const full = await app.inject({ url: `/api/tracks/${enc(id)}/stream` });
    expect(full.statusCode).toBe(200);
    expect(full.headers['content-type']).toBe('audio/mpeg');
    expect(full.headers['accept-ranges']).toBe('bytes');
    const size = Number(full.headers['content-length']);
    expect(full.rawPayload.length).toBe(size);

    const part = await app.inject({ url: `/api/tracks/${enc(id)}/stream`, headers: { range: 'bytes=100-199' } });
    expect(part.statusCode).toBe(206);
    expect(part.headers['content-range']).toBe(`bytes 100-199/${size}`);
    expect(part.rawPayload).toEqual(full.rawPayload.subarray(100, 200));

    const bad = await app.inject({ url: `/api/tracks/${enc(id)}/stream`, headers: { range: `bytes=${size + 10}-` } });
    expect(bad.statusCode).toBe(416);

    const head = await app.inject({ method: 'HEAD', url: `/api/tracks/${enc(id)}/stream` });
    expect(head.statusCode).toBe(200);
    expect(head.headers['content-length']).toBe(String(size));
  });

  it('serves synthesized mock streams with ranges', async () => {
    const r = await app.inject({ url: `/api/tracks/${enc('mock:' + MOCK_CATALOG[0].sourceId)}/stream`, headers: { range: 'bytes=0-11' } });
    expect(r.statusCode).toBe(206);
    expect(r.headers['content-type']).toBe('audio/wav');
    expect(r.rawPayload.subarray(0, 4).toString()).toBe('RIFF');
  });

  it('proxies Subsonic streams, forwarding Range and hiding credentials', async () => {
    const r = await app.inject({ url: `/api/tracks/${enc('subsonic:song-3')}/stream`, headers: { range: 'bytes=5-9' } });
    expect(r.statusCode).toBe(206);
    expect(r.headers['content-range']).toBe('bytes 5-9/1000');
    expect([...r.rawPayload]).toEqual([5, 6, 7, 8, 9]);
    expect(JSON.stringify(r.headers)).not.toContain(fake.password);
    const last = fake.state.requests.at(-1)!;
    expect(last.pathname).toBe('/rest/stream.view');
  });

  it('maps provider outages and upstream errors to HTTP errors', async () => {
    mock.online = false;
    const r = await json('GET', `/api/tracks/${enc('mock:' + MOCK_CATALOG[0].sourceId)}/stream`);
    mock.online = true;
    expect(r.status).toBe(503);

    // Song present in our index but deleted upstream -> Subsonic JSON error with HTTP 200 -> 502
    ctx.library.upsertMany([{ providerId: 'subsonic', sourceId: 'gone', kind: 'streaming', title: 'Gone', artist: 'x', album: 'x', durationSec: 1 }], 999);
    const gone = await json('GET', `/api/tracks/${enc('subsonic:gone')}/stream`);
    expect(gone.status).toBe(502);
  });

  it('returns 503 for tracks of providers that are no longer configured', async () => {
    ctx.library.upsertMany([{ providerId: 'spotify', sourceId: 'x', kind: 'streaming', title: 'x', artist: 'x', album: 'x', durationSec: 1 }], 1);
    expect((await json('GET', `/api/tracks/${enc('spotify:x')}/stream`)).status).toBe(503);
  });

  it('serves artwork from every provider type', async () => {
    const local = await app.inject({ url: `/api/tracks/${enc(await firstId('q=neon&provider=local'))}/artwork` });
    expect(local.statusCode).toBe(200);
    expect(local.headers['content-type']).toBe('image/png');
    const m = await app.inject({ url: `/api/tracks/${enc('mock:' + MOCK_CATALOG[0].sourceId)}/artwork` });
    expect(m.headers['content-type']).toContain('image/svg+xml');
    const s = await app.inject({ url: `/api/tracks/${enc('subsonic:song-1')}/artwork` });
    expect(s.statusCode).toBe(200);
    expect(fake.state.requests.at(-1)!.searchParams.get('id')).toBe('al-1'); // used coverArt id, not song id
    const none = await app.inject({ url: `/api/tracks/${enc(await firstId('q=field'))}/artwork` });
    expect(none.statusCode).toBe(404);
  });
});

describe('playlist API (mixed sources)', () => {
  it('supports full CRUD with local + streaming entries', async () => {
    const local = (await json('GET', '/api/tracks?source=local&limit=2')).body.tracks.map((t: any) => t.id);
    const ids = [local[0], `mock:${MOCK_CATALOG[0].sourceId}`, 'subsonic:song-1', local[1]];

    const created = await json('POST', '/api/playlists', { name: '  Mixed  ', trackIds: ids });
    expect(created.status).toBe(201);
    expect(created.body.name).toBe('Mixed');
    expect(created.body.entries.map((e: any) => e.trackId)).toEqual(ids);
    const id = created.body.id;

    const list = (await json('GET', '/api/playlists')).body.playlists;
    expect(list[0]).toMatchObject({ name: 'Mixed', trackCount: 4, localCount: 2, streamingCount: 2 });

    const appended = await json('POST', `/api/playlists/${id}/entries`, { trackIds: ['subsonic:song-2'] });
    expect(appended.body.entries).toHaveLength(5);

    const reordered = await json('PUT', `/api/playlists/${id}/entries`, { trackIds: [...ids].reverse() });
    expect(reordered.body.entries.map((e: any) => e.trackId)).toEqual([...ids].reverse());

    const removed = await json('DELETE', `/api/playlists/${id}/entries/0`);
    expect(removed.body.entries).toHaveLength(3);
    expect(removed.body.entries.map((e: any) => e.position)).toEqual([0, 1, 2]);

    expect((await json('PATCH', `/api/playlists/${id}`, { name: 'Renamed' })).body.name).toBe('Renamed');
    expect((await app.inject({ method: 'DELETE', url: `/api/playlists/${id}` })).statusCode).toBe(204);
    expect((await json('GET', `/api/playlists/${id}`)).status).toBe(404);
  });

  it('keeps entries whose source disappeared, with a snapshot for display', async () => {
    const pl = (await json('POST', '/api/playlists', { name: 'Fragile', trackIds: ['subsonic:song-7'] })).body;
    fake.state.songs = fake.state.songs.filter((s) => s.id !== 'song-7');
    await json('POST', '/api/providers/subsonic/refresh');
    const after = (await json('GET', `/api/playlists/${pl.id}`)).body;
    expect(after.entries[0]).toMatchObject({ trackId: 'subsonic:song-7', track: null, missing: { title: 'Remote Song 7' } });

    // Removing other songs keeps the unavailable one; undo puts the exact list back.
    const local = (await json('GET', '/api/tracks?source=local&limit=2')).body.tracks.map((t: any) => t.id);
    const full = (await json('PUT', `/api/playlists/${pl.id}/entries`, { trackIds: ['subsonic:song-7', ...local] })).body;
    expect(full.entries.map((e: any) => e.trackId)).toEqual(['subsonic:song-7', ...local]);
    const before = full.entries.map((e: any) => ({ trackId: e.trackId, title: e.track?.title ?? e.missing.title, artist: e.track?.artist ?? e.missing.artist }));
    expect((await json('PUT', `/api/playlists/${pl.id}/entries`, { trackIds: [local[1]] })).body.entries).toHaveLength(1);
    const back = (await json('PUT', `/api/playlists/${pl.id}/entries/restore`, { entries: before })).body;
    expect(back.entries.map((e: any) => e.trackId)).toEqual(['subsonic:song-7', ...local]);
    expect(back.entries[0].missing).toEqual({ title: 'Remote Song 7', artist: expect.any(String) });
    expect((await json('PUT', `/api/playlists/${pl.id}/entries/restore`, { entries: 'x' })).status).toBe(400);
    expect((await json('PUT', '/api/playlists/99999/entries/restore', { entries: [] })).status).toBe(404);
  });

  it('validates input', async () => {
    expect((await json('POST', '/api/playlists', { name: '' })).status).toBe(400);
    expect((await json('POST', '/api/playlists', { name: 'x', trackIds: 'nope' })).status).toBe(400);
    expect((await json('POST', '/api/playlists', { name: 'x', trackIds: ['local:doesnotexist'] })).status).toBe(400);
    expect((await json('GET', '/api/playlists/abc')).status).toBe(400);
    expect((await json('PUT', '/api/playlists/9999/entries', { trackIds: [] })).status).toBe(404);
  });
});

describe('removing songs from the library', () => {
  let a: FastifyInstance;
  const call = async (method: string, url: string, payload?: object) => {
    const r = await a.inject({ method: method as any, url, payload });
    return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
  };
  beforeAll(async () => {
    const config = loadConfig({ MUSIC_DIR: fixtureLibrary(), DB_PATH: ':memory:', WEB_DIST: '' });
    const db = openDatabase(':memory:');
    const lib = new LibraryRepository(db);
    const providers = new ProviderRegistry().register(new LocalFileProvider(config.musicDir, lib)).register(new MockStreamingProvider());
    a = await buildApp(config, createContext(config, db, { providers }));
    await call('POST', '/api/library/refresh');
  });
  afterAll(() => a.close());

  it('hides removed songs everywhere, deletes them from playlists, and keeps them out across rescans until restored', async () => {
    const before = (await call('GET', '/api/providers')).body.stats;
    const local = (await call('GET', '/api/tracks?source=local')).body.tracks.map((t: any) => t.id);
    const stream = (await call('GET', '/api/tracks?source=streaming')).body.tracks.map((t: any) => t.id);
    const [gone, gone2] = [stream[0], local[0]];
    const pl = (await call('POST', '/api/playlists', { name: 'Mix', trackIds: [stream[1], gone, local[1], gone, gone2, stream[2]] })).body;

    const r = await call('POST', '/api/library/remove', { trackIds: [gone, gone2, gone2, 'mock:nope'] });
    expect(r).toEqual({ status: 200, body: { removed: 2, playlistEntries: 3 } });

    const ids = async () => (await call('GET', '/api/tracks?limit=1000')).body.tracks.map((t: any) => t.id);
    expect(await ids()).not.toContain(gone);
    expect(await ids()).not.toContain(gone2);
    expect((await call('GET', '/api/providers')).body.stats).toMatchObject({ total: before.total - 2, local: before.local - 1, streaming: before.streaming - 1 });
    expect((await call('GET', `/api/tracks/${enc(gone)}`)).status).toBe(404);
    expect((await a.inject({ method: 'GET', url: `/api/tracks/${enc(gone)}/stream` })).statusCode).toBe(404);
    const title = (await call('GET', '/api/library/removed')).body.tracks.find((t: any) => t.id === gone).title;
    expect((await call('GET', `/api/tracks?q=${enc(title)}`)).body.tracks.map((t: any) => t.id)).not.toContain(gone);

    // Playlist: removed entries gone, the rest kept in order with contiguous positions.
    const after = (await call('GET', `/api/playlists/${pl.id}`)).body;
    expect(after.entries.map((e: any) => [e.position, e.trackId])).toEqual([[0, stream[1]], [1, local[1]], [2, stream[2]]]);

    // Removing again is a no-op; a full rescan/sync doesn't bring them back.
    expect((await call('POST', '/api/library/remove', { trackIds: [gone] })).body.removed).toBe(0);
    await call('POST', '/api/library/refresh');
    expect(await ids()).not.toContain(gone);

    const removed = (await call('GET', '/api/library/removed')).body.tracks;
    expect(removed.map((t: any) => t.id).sort()).toEqual([gone, gone2].sort());
    expect(removed[0]).toMatchObject({ available: true, removedAt: expect.any(String), title: expect.any(String), artist: expect.any(String) });

    expect((await call('POST', '/api/library/restore', { trackIds: [gone] })).body).toEqual({ restored: 1 });
    expect(await ids()).toContain(gone);
    expect((await call('GET', `/api/playlists/${pl.id}`)).body.entries).toHaveLength(3); // not refilled
    expect((await call('POST', '/api/library/restore', { all: true })).body).toEqual({ restored: 1 });
    expect((await call('GET', '/api/library/removed')).body.tracks).toEqual([]);
    expect((await call('GET', '/api/providers')).body.stats.total).toBe(before.total);
  });

  it('deletes removed songs for good: hidden forever, out of the list, counts gone', async () => {
    const [x, y] = (await call('GET', '/api/tracks?limit=2')).body.tracks;
    await call('PUT', '/api/stats/rating', { trackId: x.id, rating: 5 });
    await call('POST', '/api/library/remove', { trackIds: [x.id, y.id] });
    expect((await call('POST', '/api/library/removed/delete', { trackIds: [x.id, 'nope'] })).body).toEqual({ deleted: 1, kept: 0 });
    expect((await call('GET', '/api/library/removed')).body.tracks.map((t: any) => t.id)).toEqual([y.id]);
    expect((await call('POST', '/api/library/restore', { trackIds: [x.id] })).body).toEqual({ restored: 0 });
    expect((await call('POST', '/api/stats', { trackIds: [x.id] })).body).toEqual({});
    expect((await call('POST', '/api/library/removed/delete', { all: true })).body).toEqual({ deleted: 1, kept: 0 });
    expect((await call('POST', '/api/library/restore', { all: true })).body).toEqual({ restored: 0 });
    await call('POST', '/api/library/refresh');
    const ids = (await call('GET', '/api/tracks?limit=1000')).body.tracks.map((t: any) => t.id);
    expect(ids).not.toContain(x.id);
    expect(ids).not.toContain(y.id);
    expect((await call('POST', '/api/library/removed/delete', { trackIds: 'x' })).status).toBe(400);
  });

  it('validates input', async () => {
    expect((await call('POST', '/api/library/remove', { trackIds: 'x' })).status).toBe(400);
    expect((await call('POST', '/api/library/restore', { trackIds: [1] })).status).toBe(400);
  });
});

describe('liked songs and albums', () => {
  let a: FastifyInstance;
  const call = async (method: string, url: string, payload?: object) => {
    const r = await a.inject({ method: method as any, url, payload });
    return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
  };
  beforeAll(async () => {
    const config = loadConfig({ MUSIC_DIR: fixtureLibrary(), DB_PATH: ':memory:', WEB_DIST: '' });
    const db = openDatabase(':memory:');
    const lib = new LibraryRepository(db);
    const providers = new ProviderRegistry().register(new LocalFileProvider(config.musicDir, lib)).register(new MockStreamingProvider());
    a = await buildApp(config, createContext(config, db, { providers }));
    await call('POST', '/api/library/refresh');
  });
  afterAll(() => a.close());

  it('counts plays and skips, keeps ratings and sorts songs by them', async () => {
    const [x, y] = (await call('GET', '/api/tracks?source=local&limit=5')).body.tracks;
    expect((await call('POST', '/api/stats', { trackIds: [x.id] })).body).toEqual({});
    await call('POST', '/api/stats/listen', { trackId: y.id, outcome: 'play' });
    await call('POST', '/api/stats/listen', { trackId: y.id, outcome: 'play' });
    let r = await call('POST', '/api/stats/listen', { trackId: y.id, outcome: 'skip' });
    expect(r.body).toMatchObject({ plays: 2, skips: 1, rating: 0, lastPlayed: expect.any(String) });
    expect((await call('PUT', '/api/stats/rating', { trackId: x.id, rating: 5 })).body.rating).toBe(5);
    expect((await call('POST', '/api/stats/listen', { trackId: x.id, outcome: 'maybe' })).status).toBe(400);
    expect((await call('GET', '/api/tracks?sort=plays&limit=1')).body.tracks[0].id).toBe(y.id);
    expect((await call('GET', '/api/tracks?sort=rating&limit=1')).body.tracks[0].id).toBe(x.id);
    // Kept when a song is removed and restored.
    await call('POST', '/api/library/remove', { trackIds: [y.id] });
    await call('POST', '/api/library/restore', { all: true });
    r = await call('POST', '/api/stats', { trackIds: [x.id, y.id] });
    expect(Object.keys(r.body).sort()).toEqual([x.id, y.id].sort());
    await call('PUT', '/api/stats/rating', { trackId: x.id, rating: 0 });
    expect((await call('POST', '/api/stats', { trackIds: [x.id] })).body).toEqual({});
  });

  it('picks endless radio songs from the library', async () => {
    const all = (await call('GET', '/api/tracks?limit=500')).body.tracks as { id: string }[];
    const [seed, ...rest] = all;
    let r = await call('POST', '/api/radio', { seeds: [seed], exclude: [rest[0].id], count: 3 });
    expect(r.status).toBe(200);
    const ids = (r.body.tracks as { id: string }[]).map((t) => t.id);
    expect(ids.length).toBe(Math.min(3, all.length - 2));
    expect(ids).not.toContain(seed.id);
    expect(ids).not.toContain(rest[0].id);
    expect(r.body.tracks[0]).not.toHaveProperty('addedAt');
    r = await call('POST', '/api/radio', { seeds: [] });
    expect(r.status).toBe(400);
  });

  it('keeps smart playlists: ready-made ones, rules, songs and edits', async () => {
    let r = await call('GET', '/api/smart');
    expect(r.body.playlists.map((p: { name: string }) => p.name)).toEqual(['Most played', 'Not heard lately', 'Recently added', 'Top rated']);
    const local = (await call('GET', '/api/tracks?source=local&limit=50')).body.tracks;
    const g = local.find((t: { genre?: string }) => t.genre)?.genre as string;
    expect(g).toBeTruthy();
    r = await call('POST', '/api/smart', { name: 'By genre', rules: [{ field: 'genre', op: 'is', text: g.toUpperCase() }], sort: 'default', limit: null });
    expect(r.status).toBe(200);
    const id = r.body.id;
    r = await call('GET', `/api/smart/${id}`);
    expect(r.body.tracks.length).toBeGreaterThan(0);
    expect(r.body.tracks.every((t: { genre: string }) => t.genre.toLowerCase().includes(g.toLowerCase()))).toBe(true);
    expect(r.body.summary.description).toBe(`Genre is "${g.toUpperCase()}"`);
    expect((await call('POST', '/api/smart', { name: '  ' })).status).toBe(400);
    r = await call('PUT', `/api/smart/${id}`, { name: 'Everything', rules: [], limit: 2 });
    expect(r.body.name).toBe('Everything');
    expect((await call('GET', `/api/smart/${id}`)).body.tracks).toHaveLength(2);
    expect((await call('DELETE', '/api/smart/builtin-topRated')).body).toEqual({ ok: true });
    expect((await call('GET', '/api/smart')).body.playlists.map((p: { name: string }) => p.name)).toEqual(['Most played', 'Not heard lately', 'Recently added', 'Everything']);
    expect((await call('GET', '/api/smart/nope')).status).toBe(404);
  });

  it('likes songs from every source, lists them, and drops likes of removed songs', async () => {
    const local = (await call('GET', '/api/tracks?source=local&limit=5')).body.tracks[0];
    const stream = (await call('GET', '/api/tracks?source=streaming&limit=5')).body.tracks[0];
    expect((await call('GET', '/api/likes')).body).toEqual({ tracks: [], albums: [] });

    let r = await call('PUT', '/api/likes/tracks', { trackIds: [local.id, 'youtube:notInLibrary'], liked: true });
    r = await call('PUT', '/api/likes/tracks', { trackIds: [stream.id, local.id] });
    expect(r.body.tracks.map((t: any) => t.trackId).sort()).toEqual([local.id, stream.id].sort());
    expect(r.body.tracks[0]).toMatchObject({ title: expect.any(String), artist: expect.any(String), likedAt: expect.any(String) });

    const songs = (await call('GET', '/api/likes/songs')).body.entries;
    expect(songs.map((e: any) => e.track?.id).sort()).toEqual([local.id, stream.id].sort());

    await call('POST', '/api/library/remove', { trackIds: [stream.id] });
    expect((await call('GET', '/api/likes')).body.tracks.map((t: any) => t.trackId)).toEqual([local.id]);
    await call('POST', '/api/library/restore', { all: true });

    const saved = (await call('GET', '/api/likes')).body.tracks;
    expect((await call('PUT', '/api/likes/tracks', { trackIds: [local.id], liked: false })).body.tracks).toEqual([]);

    // Undo puts the like back exactly as it was.
    expect((await call('PUT', '/api/likes/tracks/restore', { tracks: saved })).body.tracks).toEqual(saved);
    expect((await call('PUT', '/api/likes/tracks/restore', { tracks: 'x' })).status).toBe(400);
  });

  it('gives playlists generated cover art from their most common genre', async () => {
    const stream = (await call('GET', '/api/tracks?source=streaming&limit=100')).body.tracks as any[];
    const genre = stream[0].genre;
    const same = stream.filter((t) => t.genre === genre);
    const other = stream.find((t) => t.genre !== genre);
    const pl = (await call('POST', '/api/playlists', { name: 'Art', trackIds: [other.id, ...same.map((t) => t.id)] })).body;
    const art = (await call('GET', '/api/playlists')).body.playlists.find((p: any) => p.id === pl.id).art;
    expect(art.genre).toBe(genre);
    expect(art.covers.length).toBeGreaterThan(0);
    expect(art.covers.every((c: any) => c.genre === genre && c.hasArtwork)).toBe(true);
  });

  it('likes albums case- and accent-insensitively', async () => {
    let r = await call('PUT', '/api/likes/albums', { album: 'Café', artist: 'Björk', liked: true });
    expect(r.body.albums).toEqual([{ key: expect.any(String), album: 'Café', artist: 'Björk', likedAt: expect.any(String) }]);
    r = await call('PUT', '/api/likes/albums', { album: 'CAFE', artist: 'bjork' });
    expect(r.body.albums).toHaveLength(1);
    r = await call('PUT', '/api/likes/albums', { album: 'cafe', artist: 'BJORK', liked: false });
    expect(r.body.albums).toEqual([]);

    // Several at once, and undo.
    await call('PUT', '/api/likes/albums', { album: 'One', artist: 'X' });
    const saved = (await call('PUT', '/api/likes/albums', { album: 'Two', artist: 'X' })).body.albums;
    expect((await call('PUT', '/api/likes/albums/remove', { keys: saved.map((a: any) => a.key) })).body.albums).toEqual([]);
    expect((await call('PUT', '/api/likes/albums/restore', { albums: saved })).body.albums).toEqual(saved);
    expect((await call('PUT', '/api/likes/albums/remove', { keys: [1] })).status).toBe(400);
    expect((await call('PUT', '/api/likes/albums/restore', { albums: {} })).status).toBe(400);
    await call('PUT', '/api/likes/albums/remove', { keys: saved.map((a: any) => a.key) });
    expect((await call('PUT', '/api/likes/albums', { album: 1 })).status).toBe(400);
    expect((await call('PUT', '/api/likes/tracks', { trackIds: 'x' })).status).toBe(400);
  });
});

describe('editing a local song\'s tags', () => {
  let a: FastifyInstance;
  const call = async (method: string, url: string, payload?: object) => {
    const r = await a.inject({ method: method as any, url, payload });
    return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
  };
  beforeAll(async () => {
    const config = loadConfig({ MUSIC_DIR: fixtureLibrary(), DB_PATH: ':memory:', WEB_DIST: '' });
    const db = openDatabase(':memory:');
    const lib = new LibraryRepository(db);
    const providers = new ProviderRegistry().register(new LocalFileProvider(config.musicDir, lib)).register(new MockStreamingProvider());
    a = await buildApp(config, createContext(config, db, { providers }));
    await call('POST', '/api/library/refresh');
  });
  afterAll(() => a.close());

  it('writes title/artist/album into every format, survives a full rescan, and resets to the original tags', async () => {
    const local = (await call('GET', '/api/tracks?source=local&limit=100')).body.tracks as any[];
    const formats = new Set<string>();
    for (const t of local) {
      if (formats.has(t.format)) continue;
      formats.add(t.format);
      const id = enc(t.id);
      expect((await call('GET', `/api/tracks/${id}/tags`)).body).toEqual({ editable: true, original: null });

      const edited = await call('PUT', `/api/tracks/${id}/tags`, { title: `  Ünïcode ${t.format} `, artist: 'Björk & Co', album: '' });
      expect(edited.status).toBe(200);
      expect(edited.body).toMatchObject({ id: t.id, title: `Ünïcode ${t.format}`, artist: 'Björk & Co', durationSec: t.durationSec });
      // An empty album tag falls back to the folder name, like any untagged file.
      expect(edited.body.album).toBeTruthy();

      // A second edit keeps the first snapshot as the original.
      await call('PUT', `/api/tracks/${id}/tags`, { title: 'Second', artist: 'X', album: 'Y' });
      const info = (await call('GET', `/api/tracks/${id}/tags`)).body;
      // The original is what the file's tags said: the shown title, or '' for an untagged file.
      expect([t.title, '']).toContain(info.original.title);

      // Searchable under the new name; still streams.
      expect((await call('GET', `/api/tracks?q=Second&source=local`)).body.tracks.map((x: any) => x.id)).toContain(t.id);
      expect((await a.inject({ method: 'GET', url: `/api/tracks/${id}/stream`, headers: { range: 'bytes=0-15' } })).statusCode).toBe(206);
    }
    expect(formats.size).toBeGreaterThanOrEqual(5);

    await call('POST', '/api/library/refresh');
    const after = (await call('GET', '/api/tracks?source=local&limit=100')).body.tracks as any[];
    expect(after.filter((t) => t.title === 'Second')).toHaveLength(formats.size);

    const one = after.find((t) => t.title === 'Second');
    const orig = local.find((t) => t.id === one.id);
    const reset = await call('DELETE', `/api/tracks/${enc(one.id)}/tags`);
    expect(reset.body).toMatchObject({ id: one.id, title: orig.title, artist: orig.artist, album: orig.album });
    expect((await call('GET', `/api/tracks/${enc(one.id)}/tags`)).body.original).toBeNull();
    // Resetting again is harmless.
    expect((await call('DELETE', `/api/tracks/${enc(one.id)}/tags`)).status).toBe(200);
  });

  it('rejects bad input and streaming songs', async () => {
    const local = (await call('GET', '/api/tracks?source=local&limit=1')).body.tracks[0];
    const stream = (await call('GET', '/api/tracks?source=streaming&limit=1')).body.tracks[0];
    expect((await call('PUT', `/api/tracks/${enc(local.id)}/tags`, { title: '  ', artist: 'a', album: 'b' })).status).toBe(400);
    expect((await call('PUT', `/api/tracks/${enc(local.id)}/tags`, { title: 'ok' })).status).toBe(400);
    expect((await call('PUT', `/api/tracks/${enc(stream.id)}/tags`, { title: 'a', artist: 'b', album: 'c' })).status).toBe(400);
    expect((await call('GET', `/api/tracks/${enc(stream.id)}/tags`)).body).toEqual({ editable: false, original: null });
    expect((await call('PUT', `/api/tracks/${enc('local:nope.mp3')}/tags`, { title: 'a', artist: 'b', album: 'c' })).status).toBe(404);
  });
});

describe('downloading missing cover art', () => {
  let a: FastifyInstance;
  let srv: import('node:http').Server;
  const hits: string[] = [];
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9]);
  const call = async (method: string, url: string, payload?: object) => {
    const r = await a.inject({ method: method as any, url, payload });
    return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
  };
  beforeAll(async () => {
    const http = await import('node:http');
    // Fake MusicBrainz + Cover Art Archive: every album/song search matches, every cover exists.
    srv = http.createServer((req, res) => {
      const u = new URL(req.url!, 'http://x');
      hits.push(u.pathname);
      const q = u.searchParams.get('query') ?? '';
      const [, name, artist] = q.match(/:"((?:[^"\\]|\\.)*)" AND artist:"((?:[^"\\]|\\.)*)"/) ?? [];
      if (u.pathname === '/ws/2/release-group/') {
        res.setHeader('content-type', 'application/json');
        return res.end(JSON.stringify({ 'release-groups': [{ id: `rg-${encodeURIComponent(name)}`, score: 100, title: name, 'artist-credit': [{ name: artist }] }] }));
      }
      if (u.pathname === '/ws/2/recording/') {
        res.setHeader('content-type', 'application/json');
        return res.end(JSON.stringify({ recordings: [{ score: 100, title: name, 'artist-credit': [{ name: artist }], releases: [{ 'release-group': { id: 'rg-song' } }] }] }));
      }
      if (u.pathname.startsWith('/caa/release-group/')) { res.setHeader('content-type', 'image/jpeg'); return res.end(JPEG); }
      res.statusCode = 404; res.end();
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    const port = (srv.address() as import('node:net').AddressInfo).port;
    const config = loadConfig({ MUSIC_DIR: fixtureLibrary(), DB_PATH: ':memory:', WEB_DIST: '' });
    const db = openDatabase(':memory:');
    const lib = new LibraryRepository(db);
    const providers = new ProviderRegistry().register(new LocalFileProvider(config.musicDir, lib)).register(new MockStreamingProvider());
    a = await buildApp(config, createContext(config, db, {
      providers, art: { musicBrainzUrl: `http://127.0.0.1:${port}/ws/2`, coverArtUrl: `http://127.0.0.1:${port}/caa`, minIntervalMs: 0 },
    }));
  });
  afterAll(async () => { await a.close(); srv.close(); });

  it('gives songs without covers a downloaded one, keeps own covers, and survives rescans without searching again', async () => {
    await call('POST', '/api/library/refresh');
    const before = (await call('GET', '/api/tracks?limit=100')).body.tracks as any[];
    const bare = before.filter((t) => !t.hasArtwork);
    const own = before.filter((t) => t.hasArtwork && t.kind === 'local');
    expect(bare.length).toBeGreaterThan(0);
    expect(own.length).toBeGreaterThan(0);
    const ownArt = await a.inject({ method: 'GET', url: `/api/tracks/${enc(own[0].id)}/artwork` });

    const st = (await call('POST', '/api/artwork/fetch')).body;
    expect(st).toMatchObject({ enabled: true, running: false, lastError: null });
    const after = new Map(((await call('GET', '/api/tracks?limit=100')).body.tracks as any[]).map((t) => [t.id, t]));
    const searchable = bare.filter((t) => t.artist !== 'Unknown Artist');
    expect(searchable.length).toBeGreaterThan(0);
    for (const t of searchable) {
      expect(after.get(t.id).hasArtwork).toBe(true);
      const r = await a.inject({ method: 'GET', url: `/api/tracks/${enc(t.id)}/artwork` });
      expect(r.statusCode).toBe(200);
      expect(r.headers['content-type']).toBe('image/jpeg');
      expect(r.rawPayload.equals(JPEG)).toBe(true);
    }
    expect(st.found).toBe(searchable.length);
    // Songs that already had a cover keep theirs (and are never searched).
    const ownAfter = await a.inject({ method: 'GET', url: `/api/tracks/${enc(own[0].id)}/artwork` });
    expect(ownAfter.rawPayload.equals(ownArt.rawPayload)).toBe(true);

    // A rescan keeps downloaded covers; the next run reuses lookups without searching.
    const n = hits.length;
    await call('POST', '/api/library/refresh');
    await call('POST', '/api/artwork/fetch');
    expect(hits.length).toBe(n);
    for (const t of searchable) expect((await call('GET', `/api/tracks/${enc(t.id)}`)).body.hasArtwork).toBe(true);
    expect((await call('GET', '/api/albums')).body.albums.every((al: any) => al.cover.hasArtwork || al.artist === 'Unknown Artist')).toBe(true);
  });
});

describe('refresh service', () => {
  it('coalesces concurrent refreshes of the same provider', async () => {
    const [a, b] = await Promise.all([ctx.service.refresh('local'), ctx.service.refresh('local')]);
    expect(a).toBe(b);
    expect(ctx.service.status.running).toBe(false);
    expect((await json('POST', '/api/providers/nope/refresh')).status).toBe(404);
  });
});

describe('parseRange', () => {
  it.each([
    [undefined, 100, null],
    ['bytes=0-9', 100, { start: 0, end: 9 }],
    ['bytes=90-', 100, { start: 90, end: 99 }],
    ['bytes=-10', 100, { start: 90, end: 99 }],
    ['bytes=-500', 100, { start: 0, end: 99 }],
    ['bytes=50-5000', 100, { start: 50, end: 99 }],
    ['bytes=100-', 100, 'invalid'],
    ['bytes=9-3', 100, 'invalid'],
    ['bytes=-0', 100, 'invalid'],
    ['bytes=0-1,5-6', 100, null],
    ['items=0-1', 100, null],
  ])('%s of %i', (h, size, out) => expect(parseRange(h as string | undefined, size)).toEqual(out));
});

describe('config', () => {
  it('only enables Subsonic when URL, user and password are all set', () => {
    expect(loadConfig({ SUBSONIC_URL: 'http://x' }).subsonic).toBeNull();
    expect(loadConfig({ SUBSONIC_URL: 'http://x/', SUBSONIC_USER: 'u', SUBSONIC_PASSWORD: 'p' }).subsonic).toMatchObject({ url: 'http://x' });
    expect(loadConfig({ MOCK_STREAMING: 'false' }).mockStreaming).toBe(false);
    expect(loadConfig({}).mockStreaming).toBe(false); // demo stream off by default
  });

  it('deletes demo songs left from older versions when the demo stream is off', async () => {
    const db = openDatabase(':memory:');
    const on = loadConfig({ MUSIC_DIR: '/nope', DB_PATH: ':memory:', MOCK_STREAMING: 'true', WEB_DIST: '', FETCH_ARTWORK: 'false' });
    const old = createContext(on, db);
    await old.service.refreshAll();
    const [a, b2, c] = MOCK_CATALOG.map((m) => `mock:${m.sourceId}`);
    old.likes!.setTracks([a], true);
    const pl = old.playlists.create('Mixed', [a, b2]);
    old.library.removeTracks([c]);
    expect(old.library.query({ providerId: 'mock' }).total).toBeGreaterThan(0);

    const ctx = createContext({ ...on, mockStreaming: false }, db);
    expect(ctx.library.query({ providerId: 'mock' }).total).toBe(0);
    expect(ctx.likes!.list().tracks).toEqual([]);
    expect(ctx.playlists.get(pl.id)!.entries).toEqual([]);
    expect(ctx.providers.all().map((p) => p.id)).not.toContain("mock");
    expect((db.prepare("SELECT COUNT(*) AS n FROM removed_tracks").get() as { n: number }).n).toBe(0);
  });

  it('serves the built UI with SPA fallback when WEB_DIST exists', async () => {
    const dist = fs.mkdtempSync('/tmp/ump-dist-');
    fs.writeFileSync(`${dist}/index.html`, '<html>ui</html>');
    const config = loadConfig({ MUSIC_DIR: '/nope', DB_PATH: ':memory:', WEB_DIST: dist, MOCK_STREAMING: 'false' });
    const a = await buildApp(config, createContext(config));
    expect((await a.inject({ url: '/playlists/3' })).body).toContain('ui');
    expect((await a.inject({ url: '/api/nope' })).statusCode).toBe(404);
    // Files added after startup (a rebuild with new hashed names) are served, not the SPA fallback.
    fs.mkdirSync(`${dist}/assets`);
    fs.writeFileSync(`${dist}/assets/app-NEWHASH.js`, 'console.log(1)');
    const js = await a.inject({ url: '/assets/app-NEWHASH.js' });
    expect(js.statusCode).toBe(200);
    expect(js.headers['content-type']).toContain('javascript');
    expect((await a.inject({ url: '/' })).body).toContain('ui');
    await a.close();
  });
});

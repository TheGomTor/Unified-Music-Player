import { describe, it, expect, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp, createContext } from '../src/app';
import { loadConfig } from '../src/config';
import { openDatabase } from '../src/db';
import { ProviderRegistry } from '../src/providers/registry';
import { LocalFileProvider } from '../src/providers/local';
import { LibraryRepository } from '../src/library/repository';
import { fixtureLibrary } from './helpers';

const apps: FastifyInstance[] = [];
async function makeApp() {
  const config = loadConfig({ MUSIC_DIR: fixtureLibrary(), DB_PATH: ':memory:', WEB_DIST: '', FETCH_ARTWORK: 'false', FETCH_LYRICS: 'false' });
  const db = openDatabase(':memory:');
  const lib = new LibraryRepository(db);
  const app = await buildApp(config, createContext(config, db, { providers: new ProviderRegistry().register(new LocalFileProvider(config.musicDir, lib)) }));
  apps.push(app);
  const call = async (method: string, url: string, payload?: unknown) => {
    const r = await app.inject({ method: method as 'GET', url, payload: payload as object });
    let body: any; try { body = r.json(); } catch { body = r.body; }
    return { status: r.statusCode, body, text: r.body };
  };
  await call('POST', '/api/library/refresh');
  return call;
}
afterAll(async () => { for (const a of apps) await a.close(); });

describe('backups and M3U on the server', () => {
  it('exports and merges into another library without losing anything', async () => {
    const one = await makeApp();
    const [x, y, z] = (await one('GET', '/api/tracks?limit=3')).body.tracks;
    const pl = (await one('POST', '/api/playlists', { name: 'Mix' })).body;
    await one('PUT', `/api/playlists/${pl.id}/entries`, { trackIds: [y.id, x.id] });
    await one('PUT', '/api/likes/tracks', { trackIds: [x.id], liked: true });
    await one('PUT', '/api/stats/rating', { trackId: y.id, rating: 5 });
    await one('POST', '/api/library/remove', { trackIds: [z.id] });
    const data = (await one('GET', '/api/backup')).body;
    expect(data.playlists).toEqual([{ name: 'Mix', createdAt: expect.any(String), entries: [{ trackId: y.id, title: y.title, artist: y.artist }, { trackId: x.id, title: x.title, artist: x.artist }] }]);

    const two = await makeApp();
    await two('POST', '/api/playlists', { name: 'Mine' });
    const r = (await two('POST', '/api/backup/merge', data)).body;
    expect(r).toMatchObject({ playlists: 1, likedSongs: 1, stats: 1, removed: 1 });
    expect((await two('GET', '/api/playlists')).body.playlists.map((p: { name: string }) => p.name)).toEqual(['Mine', 'Mix']);
    expect((await two('GET', '/api/likes')).body.tracks.map((t: { trackId: string }) => t.trackId)).toEqual([x.id]);
    expect((await two('POST', '/api/stats', { trackIds: [y.id] })).body[y.id].rating).toBe(5);
    expect((await two('GET', '/api/library/removed')).body.tracks.map((t: { id: string }) => t.id)).toEqual([z.id]);
    expect((await two('POST', '/api/backup/merge', data)).body).toMatchObject({ playlists: 0, likedSongs: 0, stats: 0, removed: 0 });
  });

  it('writes M3U with paths inside the music folder and reads it back', async () => {
    const call = await makeApp();
    const tracks = (await call('GET', '/api/tracks?limit=3')).body.tracks;
    const r = await call('POST', '/api/m3u/export', { trackIds: tracks.map((t: { id: string }) => t.id), name: 'Out' });
    expect(r.text.startsWith('#EXTM3U\n#PLAYLIST:Out\n')).toBe(true);
    expect(r.text).not.toContain(fixtureLibrary());
    const back = (await call('POST', '/api/m3u/import', { text: r.text + 'missing/file.mp3\n', name: 'x' })).body;
    expect(back).toMatchObject({ name: 'Out', matched: 3 });
    expect(back.unmatched).toHaveLength(1);
    expect((await call('GET', `/api/playlists/${back.playlistId}`)).body.entries.map((e: { trackId: string }) => e.trackId)).toEqual(tracks.map((t: { id: string }) => t.id));
  });
});

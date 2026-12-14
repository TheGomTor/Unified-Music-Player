import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import { buildApp, createContext } from '../src/app';
import { loadConfig } from '../src/config';
import { openDatabase } from '../src/db';
import { fixtureLibrary } from './helpers';

let app: FastifyInstance;
beforeAll(async () => {
  const dir = fixtureLibrary();
  // The same song twice: a copy of one file in another folder.
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  const mp3 = walk(dir).find((f) => f.endsWith('.mp3'))!;
  fs.mkdirSync(path.join(dir, 'Copies'));
  fs.copyFileSync(mp3, path.join(dir, 'Copies', 'copy.mp3'));
  const config = loadConfig({ MUSIC_DIR: dir, DB_PATH: ':memory:', WEB_DIST: '', FETCH_ARTWORK: 'false', FETCH_LYRICS: 'false' });
  const db = openDatabase(':memory:');
  app = await buildApp(config, createContext(config, db));
});
afterAll(async () => { await app.close(); });

const json = async (method: string, url: string, payload?: object) => {
  const r = await app.inject({ method: method as any, url, payload });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
};

describe('duplicates API', () => {
  it('finds copies and merges them into the kept one', async () => {
    await json('POST', '/api/library/refresh');
    const { groups } = (await json('GET', '/api/duplicates')).body;
    expect(groups).toHaveLength(1);
    const [keep, copy] = groups[0].tracks.map((t: any) => t.id);
    expect(groups[0].keep).toBe(keep);
    const other = (await json('GET', '/api/tracks?limit=100')).body.tracks.find((t: any) => t.id !== keep && t.id !== copy).id;

    const pl = (await json('POST', '/api/playlists', { name: 'Mix', trackIds: [other, copy] })).body;
    await json('PUT', '/api/likes/tracks', { trackIds: [copy], liked: true });
    await json('POST', '/api/stats/listen', { trackId: copy, outcome: 'play' });
    await json('POST', '/api/stats/listen', { trackId: keep, outcome: 'play' });

    expect((await json('POST', '/api/duplicates/merge', { merges: [{ keep, remove: [copy] }] })).body).toEqual({ removed: 1, playlists: 1 });
    expect((await json('GET', `/api/playlists/${pl.id}`)).body.entries.map((e: any) => e.trackId)).toEqual([other, keep]);
    expect((await json('GET', '/api/likes')).body.tracks.map((t: any) => t.trackId)).toEqual([keep]);
    expect((await json('POST', '/api/stats', { trackIds: [keep, copy] })).body).toMatchObject({ [keep]: { plays: 2 } });
    expect((await json('GET', '/api/library/removed')).body.tracks.map((t: any) => t.id)).toEqual([copy]);
    expect((await json('GET', '/api/duplicates')).body.groups).toEqual([]);
    expect((await json('POST', '/api/duplicates/merge', { merges: 'nope' })).body).toEqual({ removed: 0, playlists: 0 });
  });
});

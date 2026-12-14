import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp, createContext } from '../src/app';
import { loadConfig } from '../src/config';
import { openDatabase } from '../src/db';
import { fixtureLibrary } from './helpers';

let app: FastifyInstance;
beforeAll(async () => {
  const config = loadConfig({ MUSIC_DIR: fixtureLibrary(), DB_PATH: ':memory:', WEB_DIST: '', FETCH_ARTWORK: 'false', FETCH_LYRICS: 'false' });
  app = await buildApp(config, createContext(config, openDatabase(':memory:')));
  await app.inject({ method: 'POST', url: '/api/library/refresh' });
});
afterAll(async () => { await app.close(); });

const json = async (method: string, url: string, payload?: object) => {
  const r = await app.inject({ method: method as any, url, payload });
  return { status: r.statusCode, body: r.body ? JSON.parse(r.body) : null };
};

describe('listening stats API', () => {
  it('keeps played songs in the history and works out stats and recaps', async () => {
    const { body } = await json('GET', '/api/tracks?limit=5');
    const t = body.tracks[0];
    const year = new Date().getFullYear();
    await json('POST', '/api/stats/listen', { trackId: t.id, outcome: 'play', info: { startedAt: Date.now() - 60_000 } });
    await json('POST', '/api/stats/listen', { trackId: t.id, outcome: 'skip' });
    await json('POST', '/api/stats/listen', { trackId: 'youtube:zz', outcome: 'play', info: { startedAt: Date.now(), title: 'Clip', artist: 'Chan', album: null, durationSec: 100 } });
    const s = (await json('GET', '/api/stats/listening?period=week')).body;
    expect(s.plays).toBe(2);
    expect(s.topSongs.map((x: any) => x.trackId).sort()).toEqual([t.id, 'youtube:zz'].sort());
    expect(s.topSongs.find((x: any) => x.trackId === t.id).track.title).toBe(t.title);
    expect(s.years).toEqual([year]);
    expect((await json('GET', '/api/stats/listening?period=nope')).status).toBe(400);
    expect((await json('GET', `/api/stats/recap/${year}`)).body.recap.plays).toBe(2);
    expect((await json('GET', `/api/stats/recap/${year - 1}`)).body.recap).toBeNull();
  });
});

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';
import { loadConfig } from '../src/config';
import { hostAllowed, hostName } from '../src/requestGuard';

describe('request guard (DNS rebinding and cross-site changes)', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    const config = loadConfig({ MUSIC_DIR: '/nonexistent-tunebridge', DB_PATH: ':memory:', WEB_DIST: '', SCAN_ON_START: 'false', ALLOWED_HOSTS: 'music.home.lan' });
    app = await buildApp(config);
  });
  afterAll(() => app.close());

  it('reads host names', () => {
    expect(hostName('LocalHost:4000')).toBe('localhost');
    expect(hostName('[::1]:4000')).toBe('::1');
    expect(hostName('192.168.1.5')).toBe('192.168.1.5');
  });

  it('answers localhost, IP addresses, HOST and ALLOWED_HOSTS only', () => {
    const c = { host: '127.0.0.1', allowedHosts: ['music.home.lan'] };
    for (const h of ['localhost:4000', '127.0.0.1:4000', '[::1]:4000', '192.168.1.20:4000', 'app.localhost', 'music.home.lan:4000', undefined]) expect(hostAllowed(h, c)).toBe(true);
    for (const h of ['evil.example', 'evil.example:4000', 'localhost.evil.example', '127.0.0.1.nip.io']) expect(hostAllowed(h, c)).toBe(false);
    expect(hostAllowed('my-pc', { host: 'my-pc', allowedHosts: [] })).toBe(true);
  });

  it('refuses a request addressed to another name (DNS rebinding)', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/playlists', headers: { host: 'evil.example:4000' } });
    expect(r.statusCode).toBe(421);
    const ok = await app.inject({ method: 'GET', url: '/api/playlists', headers: { host: 'localhost:4000' } });
    expect(ok.statusCode).toBe(200);
    const named = await app.inject({ method: 'GET', url: '/api/playlists', headers: { host: 'music.home.lan:4000' } });
    expect(named.statusCode).toBe(200);
  });

  it('refuses changes sent by another website, allows its own page', async () => {
    const body = { name: 'Mine' };
    const evil = await app.inject({ method: 'POST', url: '/api/playlists', headers: { host: 'localhost:4000', origin: 'https://evil.example' }, payload: body });
    expect(evil.statusCode).toBe(403);
    const marked = await app.inject({ method: 'POST', url: '/api/playlists', headers: { host: 'localhost:4000', 'sec-fetch-site': 'cross-site' }, payload: body });
    expect(marked.statusCode).toBe(403);
    const nul = await app.inject({ method: 'DELETE', url: '/api/playlists/1', headers: { host: 'localhost:4000', origin: 'null' } });
    expect(nul.statusCode).toBe(403);
    const own = await app.inject({ method: 'POST', url: '/api/playlists', headers: { host: 'localhost:4000', origin: 'http://localhost:4000', 'sec-fetch-site': 'same-origin' }, payload: body });
    expect(own.statusCode).toBeLessThan(300);
    const tool = await app.inject({ method: 'POST', url: '/api/playlists', headers: { host: 'localhost:4000' }, payload: body });
    expect(tool.statusCode).toBeLessThan(300);
    // Reading from another site is still blocked by the browser (no CORS headers), and isn't a change.
    const read = await app.inject({ method: 'GET', url: '/api/playlists', headers: { host: 'localhost:4000', origin: 'https://evil.example' } });
    expect(read.statusCode).toBe(200);
    expect(read.headers['access-control-allow-origin']).toBeUndefined();
  });
});

import { describe, it, expect } from 'vitest';
import { openDatabase } from '../src/db';
import { createArtistInfoService, createSimilarService } from '../src/artistInfo';

const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
function fakeMb() {
  let calls = 0;
  const fn = (async (input: string) => {
    calls++;
    const u = new URL(input);
    if (u.pathname === '/ws/2/artist/') return json({ artists: [{ id: 'a1', name: 'Aurora Lane', score: 100 }] });
    if (u.pathname === '/ws/2/artist/a1') return json({ id: 'a1', name: 'Aurora Lane', type: 'Person', 'life-span': { begin: '1990' } });
    if (u.pathname === '/ws/2/release-group') return json({ 'release-groups': [{ id: 'g1', title: 'Night Drive', 'primary-type': 'Album', 'first-release-date': '2020' }], 'release-group-count': 1 });
    return json({});
  }) as unknown as typeof fetch;
  return { fn, calls: () => calls };
}

describe('artist info on the server', () => {
  it('looks an artist up once and keeps it in the database', async () => {
    const db = openDatabase(':memory:');
    const net = fakeMb();
    const opts = { online: true, client: { fetch: net.fn, musicBrainzUrl: 'https://mb.test/ws/2', minIntervalMs: 0, sleep: async () => {} } };
    const first = await createArtistInfoService(db, opts).get('Aurora Lane');
    expect(first).toMatchObject({ status: 'found', info: { mbid: 'a1', discography: [{ title: 'Night Drive', year: 2020 }] } });
    const n = net.calls();
    expect((await createArtistInfoService(db, opts).get('aurora lane')).info?.mbid).toBe('a1');
    expect(net.calls()).toBe(n);
  });

  it('looks nothing up when FETCH_ARTIST_INFO is off', async () => {
    const net = fakeMb();
    const svc = createArtistInfoService(openDatabase(':memory:'), { online: false, client: { fetch: net.fn } });
    expect((await svc.get('Aurora Lane')).status).toBe('off');
    expect(net.calls()).toBe(0);
  });
});

function fakeDeezer() {
  let calls = 0;
  const fn = (async (input: string) => {
    calls++;
    const u = new URL(input);
    if (u.pathname === '/search/artist') return json({ data: [{ id: 1, name: 'Aurora Lane' }] });
    if (u.pathname === '/artist/1/related') return json({ data: [{ id: 2, name: 'Night Coast', picture_medium: 'https://img.test/2.jpg', nb_fan: 50 }] });
    if (u.pathname === '/artist/2/top') return json({ data: [{ title: 'Low Tide', duration: 200, artist: { name: 'Night Coast' }, album: { title: 'Shore', cover_medium: 'https://img.test/s.jpg' } }] });
    return json({ data: [] });
  }) as unknown as typeof fetch;
  return { fn, calls: () => calls };
}

describe('similar music on the server', () => {
  it('finds similar artists once and keeps them next to the artist info', async () => {
    const db = openDatabase(':memory:');
    const net = fakeDeezer();
    const opts = { online: true, client: { fetch: net.fn, baseUrl: 'https://dz.test' } };
    const first = await createSimilarService(db, opts).get('Aurora Lane');
    expect(first).toMatchObject({ status: 'found', info: { artists: [{ name: 'Night Coast' }], songs: [{ title: 'Low Tide', artist: 'Night Coast' }] } });
    const n = net.calls();
    expect((await createSimilarService(db, opts).get('AURORA LANE')).status).toBe('found');
    expect(net.calls()).toBe(n);
    expect((await createSimilarService(db, { ...opts, online: false }).get('Someone Else')).status).toBe('off');
    expect(net.calls()).toBe(n);
  });
});

import { describe, it, expect } from 'vitest';
import { DeezerClient, SimilarService, artistInfoKey, type LookupRecord, type SimilarMusic } from '../src';

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });

function fake(opts: { quota?: boolean; down?: boolean } = {}) {
  const calls: string[] = [];
  const fn = (async (input: string) => {
    const u = new URL(input);
    calls.push(u.pathname + u.search);
    if (opts.down) throw new TypeError('Failed to fetch');
    if (opts.quota) return json({ error: { type: 'Exception', message: 'Quota limit exceeded', code: 4 } });
    if (u.pathname === '/search/artist') return json({ data: [{ id: 9, name: 'Queens of the Stone Age' }, { id: 1, name: 'Queen', picture_medium: 'q.jpg' }] });
    if (u.pathname === '/artist/1/related') return json({ data: [
      { id: 2, name: 'David Bowie', picture_medium: 'b.jpg', nb_fan: 100 },
      { id: 3, name: 'Elton John', picture_medium: 'e.jpg', nb_fan: 90 },
      { id: 1, name: 'Queen' },
      { id: 4, name: 'Def Leppard' },
    ] });
    if (u.pathname === '/artist/2/top') return json({ data: [{ title: 'Heroes', duration: 370, artist: { name: 'David Bowie' }, album: { title: 'Heroes', cover_medium: 'h.jpg' } }, { title: 'Changes', artist: { name: 'David Bowie' } }] });
    if (u.pathname === '/artist/3/top') return json({ data: [{ title: 'Rocket Man', artist: { name: 'Elton John' } }] });
    if (u.pathname === '/artist/4/top') return json({}, 500);
    return json({ data: [] });
  }) as unknown as typeof fetch;
  return { client: new DeezerClient({ fetch: fn, baseUrl: 'https://dz.test' }), calls };
}

describe('DeezerClient', () => {
  it('finds the artist by exact name, then related artists and their top songs mixed', async () => {
    const { client, calls } = fake();
    const m = (await client.find('queen'))!;
    expect(m.artist).toBe('Queen');
    expect(m.artists.map((a) => a.name)).toEqual(['David Bowie', 'Elton John', 'Def Leppard']);
    expect(m.artists[0]).toEqual({ name: 'David Bowie', picture: 'b.jpg', fans: 100 });
    expect(m.songs.map((s) => s.title)).toEqual(['Heroes', 'Rocket Man', 'Changes']); // one per artist first; a failed list is skipped
    expect(m.songs[0]).toMatchObject({ artist: 'David Bowie', album: 'Heroes', cover: 'h.jpg', durationSec: 370 });
    expect(calls[0]).toBe('/search/artist?q=queen&limit=10');
  });
  it('finds nothing without an exact name', async () => {
    expect(await fake().client.find('Queens')).toBeNull();
  });
  it('turns Deezer errors and network failures into errors', async () => {
    await expect(fake({ quota: true }).client.find('Queen')).rejects.toThrow(/Quota/);
    await expect(fake({ down: true }).client.find('Queen')).rejects.toThrow(/Couldn't reach Deezer/);
  });
  it('is cached like artist info', async () => {
    const { client, calls } = fake();
    const m = new Map<string, LookupRecord<SimilarMusic>>();
    const svc = new SimilarService({ client, store: { get: async (k) => m.get(k), set: async (k, r) => { m.set(k, r); } } });
    expect((await svc.get('Queen')).status).toBe('found');
    const n = calls.length;
    await svc.get('QUEEN');
    expect(calls).toHaveLength(n);
    expect(m.has(artistInfoKey('Queen'))).toBe(true);
  });
});

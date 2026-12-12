import { describe, it, expect } from 'vitest';
import { CoverArtClient, fetchMissingArt, planArtTargets, needsLookup, luceneQuote, sameName, ART_RETRY_NONE_MS, type ArtLookup, type ArtStore, type Track } from '../src';

const track = (id: string, over: Partial<Track> = {}): Track => ({
  id, providerId: 'local', sourceId: id, kind: 'local', title: `Song ${id}`, artist: 'Aurora Lane', album: 'Night Drive',
  albumArtist: null, trackNo: 1, discNo: null, year: null, genre: null, durationSec: 100, format: 'mp3', hasArtwork: false, ...over,
});

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]);

/** Fake MusicBrainz + Cover Art Archive. */
function fakeServer(opts: { down?: boolean; busyOnce?: boolean } = {}) {
  const calls: string[] = [];
  let busy = opts.busyOnce ?? false;
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  const f = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    calls.push(url.pathname + (url.searchParams.get('query') ? ` ${url.searchParams.get('query')}` : ''));
    if (opts.down) throw new TypeError('Failed to fetch');
    if (url.hostname === 'mb.test') {
      if (busy) { busy = false; return json({ error: 'slow down' }, 503); }
      const q = url.searchParams.get('query') ?? '';
      if (url.pathname.endsWith('/release-group/')) {
        if (q.includes('"Night Drive"')) return json({ 'release-groups': [
          { id: 'rg-wrong', score: 100, title: 'Night Drive', 'artist-credit': [{ name: 'Someone Else' }] },
          { id: 'rg-noart', score: 98, title: 'Night Drive', 'artist-credit': [{ name: 'Aurora Lane' }] },
          { id: 'rg-good', score: 95, title: 'Night Drive (Deluxe)', 'artist-credit': [{ artist: { name: 'Aurora Lane' } }] },
        ] });
        return json({ 'release-groups': [{ id: 'rg-low', score: 40, title: 'Nope', 'artist-credit': [{ name: 'Aurora Lane' }] }] });
      }
      if (url.pathname.endsWith('/recording/')) {
        if (q.includes('"Lonely Single"')) return json({ recordings: [{ score: 100, title: 'Lonely Single', 'artist-credit': [{ name: 'Café Strings' }],
          releases: [{ 'release-group': { id: 'rg-comp' } }, { 'release-group': { id: 'rg-single', 'primary-type': 'Single' } }] }] });
        return json({ recordings: [] });
      }
    }
    if (url.hostname === 'caa.test') {
      const id = url.pathname.split('/')[2];
      if (id === 'rg-good' || id === 'rg-single') return new Response(JPEG, { status: 200, headers: { 'content-type': 'image/jpeg' } });
      return new Response('not found', { status: 404 });
    }
    return new Response('?', { status: 500 });
  }) as typeof fetch;
  return { f, calls };
}

function memStore() {
  const lookups = new Map<string, ArtLookup>();
  const images = new Map<string, Uint8Array>();
  const assigned = new Map<string, string>();
  const store: ArtStore = {
    getLookup: (k) => lookups.get(k) ?? null,
    putLookup: (l) => void lookups.set(l.key, l),
    saveImage: async (img) => { const h = `h${images.size + 1}`; images.set(h, img.data); return h; },
    assign: (ids, h) => { for (const id of ids) assigned.set(id, h); },
  };
  return { store, lookups, images, assigned };
}

const client = (f: typeof fetch, sleeps: number[] = []) => {
  let t = 0;
  return new CoverArtClient({ fetch: f, musicBrainzUrl: 'https://mb.test/ws/2', coverArtUrl: 'https://caa.test', now: () => t, sleep: async (ms) => { sleeps.push(ms); t += ms; } });
};

describe('planning cover searches', () => {
  it('groups an album into one search, falls back to the song, and skips what can\'t be searched', () => {
    const plan = planArtTargets([
      track('1'), track('2', { albumArtist: 'aurora lane' }), track('3', { hasArtwork: true }),
      track('4', { album: 'Unknown Album', title: 'Lonely Single', artist: 'Café Strings' }),
      track('5', { album: 'Unknown Album', artist: 'Unknown Artist' }),
      track('6', { album: 'Night Drive', artist: 'Unknown Artist' }),
    ]);
    expect(plan.map((p) => [p.album ?? p.title, p.trackIds])).toEqual([['Night Drive', ['1', '2']], ['Lonely Single', ['4']]]);
  });
  it('quotes queries and matches names loosely', () => {
    expect(luceneQuote('AC/DC "Live"\\')).toBe('"AC/DC \\"Live\\"\\\\"');
    expect(sameName('The Beatles', 'beatles')).toBe(true);
    expect(sameName('Sigur Rós', 'Sigur Ros')).toBe(true);
    expect(sameName('Night Drive (Deluxe)', 'Night Drive')).toBe(true);
    expect(sameName('Someone Else', 'Aurora Lane')).toBe(false);
  });
  it('retries "not found" only after a month', () => {
    const at = Date.parse('2026-01-01T00:00:00Z');
    expect(needsLookup(null, at)).toBe(true);
    expect(needsLookup({ key: 'k', status: 'found', hash: 'h', checkedAt: '2020-01-01T00:00:00Z' }, at)).toBe(false);
    expect(needsLookup({ key: 'k', status: 'none', hash: null, checkedAt: '2025-12-20T00:00:00Z' }, at)).toBe(false);
    expect(needsLookup({ key: 'k', status: 'none', hash: null, checkedAt: '2025-12-20T00:00:00Z' }, at + ART_RETRY_NONE_MS)).toBe(true);
  });
});

describe('fetchMissingArt', () => {
  it('finds album and single covers, skips wrong artists and covers that don\'t exist, and remembers results', async () => {
    const { f, calls } = fakeServer();
    const sleeps: number[] = [];
    const s = memStore();
    const tracks = [track('1'), track('2'), track('4', { album: 'Unknown Album', title: 'Lonely Single', artist: 'Café Strings' }), track('7', { album: 'Obscure', title: 'x' })];
    const r = await fetchMissingArt(tracks, s.store, client(f, sleeps), { now: () => Date.parse('2026-01-01T00:00:00Z') });
    expect(r).toEqual({ searched: 3, found: 2, notFound: 1, reused: 0, error: null });
    expect(Object.fromEntries(s.assigned)).toEqual({ 1: 'h1', 2: 'h1', 4: 'h2' });
    expect(s.images.get('h1')).toEqual(JPEG);
    // Never asked the archive for the other artist's album; tried the cover-less one first.
    expect(calls.filter((c) => c.startsWith('/release-group/'))).toEqual(['/release-group/rg-noart/front-500', '/release-group/rg-good/front-500', '/release-group/rg-single/front-500']);
    // MusicBrainz requests were spaced at least a second apart.
    expect(sleeps.length).toBeGreaterThanOrEqual(2);
    expect(sleeps.every((ms) => ms >= 1000)).toBe(true);

    // Next run: a new song of the same album reuses the cover with no network at all.
    const n = calls.length;
    const r2 = await fetchMissingArt([track('9')], s.store, client(f), { now: () => Date.parse('2026-01-02T00:00:00Z') });
    expect(r2).toMatchObject({ searched: 0, reused: 1 });
    expect(s.assigned.get('9')).toBe('h1');
    expect(calls.length).toBe(n);
  });

  it('waits and retries when MusicBrainz is busy, and stops quietly when offline', async () => {
    const busy = fakeServer({ busyOnce: true });
    const s = memStore();
    expect((await fetchMissingArt([track('1')], s.store, client(busy.f))).found).toBe(1);

    const down = fakeServer({ down: true });
    const s2 = memStore();
    const r = await fetchMissingArt([track('1'), track('4', { album: 'Other' })], s2.store, client(down.f));
    expect(r.error).toMatch(/unreachable/);
    expect(r.searched).toBe(1);
    expect(s2.lookups.size).toBe(0); // nothing remembered, so the next run tries again
  });

  it('respects maxSearches and shouldStop', async () => {
    const { f } = fakeServer();
    const s = memStore();
    const tracks = [track('1'), track('4', { album: 'A2' }), track('5', { album: 'A3' })];
    expect((await fetchMissingArt(tracks, s.store, client(f), { maxSearches: 1 })).searched).toBe(1);
    expect((await fetchMissingArt(tracks, memStore().store, client(f), { shouldStop: () => true })).searched).toBe(0);
  });
});

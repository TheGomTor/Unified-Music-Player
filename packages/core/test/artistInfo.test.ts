import { describe, it, expect } from 'vitest';
import { ArtistInfoClient, ArtistInfoService, activeYears, artistInfoKey, ownsRelease, pickArtist, ARTIST_INFO_REFRESH_MS, type ArtistInfoRecord } from '../src';

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });

function fake(opts: { wiki?: 'direct' | 'wikidata' | 'none' | 'disambiguation'; down?: boolean; busyOnce?: boolean; groups?: number } = {}) {
  const calls: string[] = [];
  let busy = opts.busyOnce ?? false;
  const f = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    calls.push(`${url.hostname}${url.pathname}${url.search}`);
    if (opts.down) throw new TypeError('Failed to fetch');
    if (url.hostname === 'mb.test') {
      if (busy) { busy = false; return json({ error: 'slow' }, 503); }
      if (url.pathname === '/ws/2/artist/') return json({ artists: [
        { id: 'a-wrong', name: 'Queen Latifah', score: 100 },
        { id: 'a-queen', name: 'Queen', score: 95 },
      ] });
      if (url.pathname === '/ws/2/artist/a-queen') {
        const wiki = opts.wiki ?? 'direct';
        const rels = [
          { type: 'member of band', direction: 'backward', artist: { name: 'Freddie Mercury' }, begin: '1970', end: '1991', ended: true },
          { type: 'member of band', direction: 'backward', artist: { name: 'Brian May' }, begin: '1970', ended: false },
          { type: 'member of band', direction: 'backward', artist: { name: 'Brian May' }, begin: '1970', ended: false },
          { type: 'member of band', direction: 'forward', artist: { name: 'Supergroup' } },
          wiki === 'direct' || wiki === 'disambiguation' ? { type: 'wikipedia', url: { resource: 'https://en.wikipedia.org/wiki/Queen_(band)' } } : null,
          wiki === 'wikidata' ? { type: 'wikidata', url: { resource: 'https://www.wikidata.org/wiki/Q15862' } } : null,
        ].filter(Boolean);
        return json({ id: 'a-queen', name: 'Queen', type: 'Group', area: { name: 'United Kingdom' },
          'life-span': { begin: '1970-06-27', ended: false }, genres: [{ name: 'pop rock', count: 3 }, { name: 'rock', count: 9 }], relations: rels });
      }
      if (url.pathname === '/ws/2/release-group') {
        const off = Number(url.searchParams.get('offset'));
        const total = opts.groups ?? 4;
        if (total > 100) {
          const page = Array.from({ length: Math.min(100, total - off) }, (_, i) => ({ id: `g${off + i}`, title: `Album ${off + i}`, 'primary-type': 'Album', 'first-release-date': '1980' }));
          return json({ 'release-groups': page, 'release-group-count': total });
        }
        return json({ 'release-group-count': 5, 'release-groups': [
          { id: 'g1', title: 'A Night at the Opera', 'primary-type': 'Album', 'first-release-date': '1975-11-21' },
          { id: 'g2', title: 'Greatest Hits', 'primary-type': 'Album', 'secondary-types': ['Compilation'], 'first-release-date': '1981' },
          { id: 'g3', title: 'Innuendo', 'primary-type': 'Album', 'first-release-date': '1991-02-04' },
          { id: 'g4', title: 'Bohemian Rhapsody', 'primary-type': 'Single', 'first-release-date': '1975-10-31' },
          { id: 'g5', title: 'Mystery EP', 'primary-type': 'EP' },
        ] });
      }
    }
    if (url.hostname === 'wd.test') return json({ entities: { Q15862: { sitelinks: { enwiki: { title: 'Queen (band)' } } } } });
    if (url.hostname === 'wiki.test') {
      if (opts.wiki === 'disambiguation') return json({ type: 'disambiguation', extract: 'Queen may refer to' });
      return json({ type: 'standard', title: 'Queen (band)', extract: 'Queen are a British rock band formed in London in 1970.',
        thumbnail: { source: 'https://upload.test/queen.jpg' }, content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Queen_(band)' } } });
    }
    return json({}, 404);
  }) as typeof fetch;
  const client = new ArtistInfoClient({ fetch: f, sleep: async () => {}, musicBrainzUrl: 'https://mb.test/ws/2',
    wikipediaUrl: 'https://wiki.test', wikidataUrl: 'https://wd.test', minIntervalMs: 0 });
  return { client, calls };
}

describe('ArtistInfoClient', () => {
  it('reads facts, members, genres, studio releases and the Wikipedia summary', async () => {
    const { client, calls } = fake();
    const info = (await client.find('queen'))!;
    expect(info.mbid).toBe('a-queen');
    expect(info).toMatchObject({ name: 'Queen', kind: 'Group', area: 'United Kingdom', begin: '1970-06-27', ended: false });
    expect(info.genres).toEqual(['rock', 'pop rock']);
    expect(info.members.map((m) => m.name)).toEqual(['Brian May', 'Freddie Mercury']);
    expect(info.discography.map((d) => d.title)).toEqual(['Innuendo', 'A Night at the Opera', 'Bohemian Rhapsody', 'Mystery EP']);
    expect(info.discography[2].type).toBe('Single');
    expect(info.bio).toMatchObject({ text: expect.stringContaining('British rock band'), image: 'https://upload.test/queen.jpg' });
    expect(calls.some((c) => c.includes('wiki.test/api/rest_v1/page/summary/Queen_(band)'))).toBe(true);
    expect(calls.every((c) => !c.startsWith('mb.test') || c.includes('fmt=json'))).toBe(true);
  });

  it('finds the article through Wikidata when MusicBrainz has no Wikipedia link', async () => {
    const { client, calls } = fake({ wiki: 'wikidata' });
    expect((await client.find('Queen'))!.bio?.title).toBe('Queen (band)');
    expect(calls.some((c) => c.startsWith('wd.test/wiki/Special:EntityData/Q15862.json'))).toBe(true);
  });

  it('has no bio without an article or for a disambiguation page', async () => {
    expect((await fake({ wiki: 'none' }).client.find('Queen'))!.bio).toBeNull();
    expect((await fake({ wiki: 'disambiguation' }).client.find('Queen'))!.bio).toBeNull();
  });

  it('pages through big discographies up to the cap', async () => {
    const { client } = fake({ groups: 250 });
    expect((await client.find('Queen'))!.discography).toHaveLength(250);
  });

  it('waits and retries when MusicBrainz is busy, and reports a network failure', async () => {
    expect(await fake({ busyOnce: true }).client.find('Queen')).not.toBeNull();
    await expect(fake({ down: true }).client.find('Queen')).rejects.toThrow(/Couldn't reach/);
  });

  it('only takes an exact name (or alias) with a good score', () => {
    expect(pickArtist([{ id: 'x', name: 'Queens of the Stone Age', score: 100 }], 'Queen')).toBeNull();
    expect(pickArtist([{ id: 'x', name: 'Beatles', score: 92 }], 'The Beatles')?.id).toBe('x');
    expect(pickArtist([{ id: 'x', name: 'Sixto Rodriguez', score: 95, aliases: [{ name: 'Rodriguez' }] }], 'rodríguez')?.id).toBe('x');
    expect(pickArtist([{ id: 'x', name: 'Queen', score: 60 }], 'Queen')).toBeNull();
  });
});

describe('artist info helpers', () => {
  it('marks releases that are in the library', () => {
    expect(ownsRelease('A Night at the Opera', ['a night at the opera (Deluxe Edition)'])).toBe(true);
    expect(ownsRelease('Innuendo', ['A Night at the Opera'])).toBe(false);
  });
  it('writes the active years', () => {
    expect(activeYears({ kind: 'Group', begin: '1970-06-27', end: null, ended: false })).toBe('1970–present');
    expect(activeYears({ kind: 'Group', begin: '1962', end: '1970', ended: true })).toBe('1962–1970');
    expect(activeYears({ kind: 'Person', begin: '1946-09-05', end: '1991-11-24', ended: true })).toBe('1946–1991');
    expect(activeYears({ kind: 'Person', begin: '1962', end: null, ended: false })).toBe('born 1962');
    expect(activeYears({ kind: 'Group', begin: null, end: null, ended: false })).toBeNull();
  });
  it('keys names without case, accents or punctuation', () => {
    expect(artistInfoKey('  Beyoncé! ')).toBe(artistInfoKey('beyonce'));
  });
});

describe('ArtistInfoService', () => {
  const store = () => {
    const m = new Map<string, ArtistInfoRecord>();
    return { m, get: async (k: string) => m.get(k), set: async (k: string, r: ArtistInfoRecord) => { m.set(k, r); } };
  };
  it('keeps answers for 30 days, then looks again', async () => {
    let now = 1000, calls = 0;
    const s = store();
    const svc = new ArtistInfoService({ store: s, now: () => now, client: { find: async () => { calls++; return null; } } });
    expect((await svc.get('Nobody')).status).toBe('none');
    await svc.get('nobody');
    expect(calls).toBe(1);
    now += ARTIST_INFO_REFRESH_MS + 1;
    await svc.get('Nobody');
    expect(calls).toBe(2);
  });
  it('says why when switched off, and falls back to an older answer when offline', async () => {
    const s = store();
    const info = (await fake().client.find('Queen'))!;
    s.m.set(artistInfoKey('Queen'), { at: 0, status: 'found', info });
    let reason: string | null = 'Off';
    const svc = new ArtistInfoService({ store: s, now: () => ARTIST_INFO_REFRESH_MS * 2, blocked: () => reason, client: { find: async () => { throw new Error('offline'); } } });
    expect((await svc.get('Queen')).info?.mbid).toBe('a-queen');
    expect(await svc.get('Abba')).toEqual({ status: 'off', info: null, error: 'Off' });
    reason = null;
    expect((await svc.get('Queen')).status).toBe('found');
    expect(await svc.get('Abba')).toMatchObject({ status: 'error', error: 'offline' });
  });
});

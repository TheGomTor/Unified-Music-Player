import { describe, expect, it } from 'vitest';
import { CatalogStore, cleanDeezerGenre, DeezerGenreClient, genreLookupKey } from '../src';

function fakeDeezer(routes: Record<string, unknown>) {
  const calls: string[] = [];
  const fetch = (async (url: string) => {
    const u = new URL(url);
    const path = u.pathname + (u.searchParams.get('q') ? `?${u.searchParams.get('q')}` : '');
    calls.push(path);
    const body = routes[path] ?? { data: [] };
    return new Response(JSON.stringify(body), { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  return { client: new DeezerGenreClient({ fetch, baseUrl: 'https://dz.test' }), calls };
}

describe('genreLookupKey', () => {
  it('keys by album when there is one, else by song, and skips unknown artists and mixes', () => {
    expect(genreLookupKey({ title: 'Lose Yourself', artist: 'Eminem', album: 'Curtain Call (Deluxe)' })).toBe('a:eminem|curtain call');
    expect(genreLookupKey({ title: 'Eminem - Lose Yourself (Official Video)', artist: 'EminemVEVO', album: '' })).toBe('s:eminem|lose yourself');
    expect(genreLookupKey({ title: 'x', artist: 'Unknown Artist', album: 'y' })).toBeNull();
    expect(genreLookupKey({ title: 'Mix', artist: 'DJ', album: 'z', providerId: 'mixcloud' })).toBeNull();
    expect(genreLookupKey({ title: 'Song', artist: 'The Killers feat. Someone', album: 'Hot Fuss' })).toBe('a:killers|hot fuss');
  });
});

describe('cleanDeezerGenre', () => {
  it('keeps one genre per name', () => {
    expect(cleanDeezerGenre('Rap/Hip Hop')).toBe('Hip-Hop');
    expect(cleanDeezerGenre('Films/Games')).toBe('Soundtrack');
    expect(cleanDeezerGenre('Soul & Funk')).toBe('Soul & Funk');
    expect(cleanDeezerGenre('Pop')).toBe('Pop');
    expect(cleanDeezerGenre('')).toBeNull();
  });
});

describe('DeezerGenreClient', () => {
  it('finds the album by artist and title and takes its first genre', async () => {
    const { client } = fakeDeezer({
      '/search/album?artist:"Kansas" album:"Leftoverture"': { data: [{ id: 9, title: 'Leftoverture (Expanded)', artist: { name: 'Kansas' } }] },
      '/album/9': { id: 9, genres: { data: [{ name: 'Rock' }, { name: 'Pop' }] } },
    });
    expect(await client.find({ title: 'Carry on Wayward Son', artist: 'Kansas', album: 'Leftoverture' })).toBe('Rock');
  });

  it('falls back to the song, cleaning YouTube titles, and needs the same artist', async () => {
    const { client, calls } = fakeDeezer({
      '/search/track?artist:"Eminem" track:"Lose Yourself"': { data: [
        { title: 'Lose Yourself', artist: { name: 'Someone Else' }, album: { id: 1 } },
        { title: 'Lose Yourself', artist: { name: 'Eminem' }, album: { id: 2 } },
      ] },
      '/album/2': { genres: { data: [{ name: 'Rap/Hip Hop' }] } },
    });
    expect(await client.find({ title: 'Eminem - Lose Yourself (Official Video)', artist: 'EminemVEVO', album: null })).toBe('Hip-Hop');
    expect(calls).not.toContain('/album/1');
  });

  it('answers null when nothing matches and throws on Deezer errors', async () => {
    const { client } = fakeDeezer({ '/search/track?artist:"Nobody" track:"Nothing"': { data: [{ title: 'Nothing', artist: { name: 'Somebody' }, album: { id: 3 } }] } });
    expect(await client.find({ title: 'Nothing', artist: 'Nobody' })).toBeNull();
    const failing = new DeezerGenreClient({ fetch: (async () => new Response(JSON.stringify({ error: { code: 4, message: 'Quota limit exceeded' } }))) as unknown as typeof fetch });
    await expect(failing.find({ title: 'a', artist: 'b' })).rejects.toThrow(/Quota/);
  });
});

describe('CatalogStore genre fill', () => {
  it('fills only songs without a genre, on every read', () => {
    const c = new CatalogStore();
    c.upsert({ providerId: 'local', sourceId: '1', kind: 'local', title: 'A', artist: 'X', album: 'Y', genre: null } as never);
    c.upsert({ providerId: 'local', sourceId: '2', kind: 'local', title: 'B', artist: 'X', album: 'Y', genre: 'Jazz' } as never);
    c.setGenreFill(() => 'Rock');
    const byId = new Map(c.browseTracks().map((t) => [t.id, t.genre]));
    expect(byId.get('local:1')).toBe('Rock');
    expect(byId.get('local:2')).toBe('Jazz');
    expect(c.getMany(['local:1']).get('local:1')?.genre).toBe('Rock');
  });
});

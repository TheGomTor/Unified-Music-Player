import { describe, it, expect } from 'vitest';
import { SoundCloudClient, cleanSoundCloudLink, clientIdIn, findSoundCloudClientId, pickTranscoding, soundCloudArt, soundCloudPlayable, soundCloudToTrack, type SoundCloudRawTrack } from '../src/soundcloud';

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
const ID1 = 'a'.repeat(32), ID2 = 'B'.repeat(32);
const mp3 = (protocol: string, snipped = false) => ({ url: `https://sc.test/media/${protocol}`, snipped, format: { protocol, mime_type: 'audio/mpeg' } });
const track = (id: number, over: Partial<SoundCloudRawTrack> = {}): SoundCloudRawTrack => ({
  id, kind: 'track', title: `Song ${id}`, duration: 200000, full_duration: 200000, artwork_url: `https://i1.sndcdn.com/artworks-${id}-large.jpg`,
  policy: 'ALLOW', user: { id: 9, username: 'Night Coast' }, created_at: '2021-05-01T00:00:00Z', media: { transcodings: [mp3('progressive')] }, ...over,
});

function fakeSite() {
  const calls: string[] = [];
  let valid = ID2;
  const fn = (async (input: string) => {
    calls.push(input);
    const u = new URL(input);
    if (u.host === 'site.test' && u.pathname === '/') return new Response('<html><script crossorigin src="https://a-v2.sndcdn.com/assets/0-a.js"></script><script crossorigin src="https://a-v2.sndcdn.com/assets/49-b.js"></script></html>');
    if (u.pathname === '/assets/49-b.js') return new Response(`x={client_id:"${valid}",env:"production"}`);
    if (u.pathname === '/assets/0-a.js') return new Response('nothing here');
    if (u.searchParams.get('client_id') !== valid) return json({}, 401);
    if (u.pathname === '/search/tracks') return json({ collection: [track(1), track(2, { policy: 'SNIP' }), track(3, { media: { transcodings: [mp3('hls', true)] } }), track(4, { media: { transcodings: [mp3('hls')] } })], next_href: 'x' });
    if (u.pathname === '/playlists/7') return json({ id: 7, title: 'Tide EP', is_album: true, user: { username: 'Night Coast' }, track_count: 3, tracks: [track(1), { id: 5 }, { id: 6 }] });
    if (u.pathname === '/tracks') return json(u.searchParams.get('ids')!.split(',').map(Number).reverse().map((id) => track(id)));
    if (u.pathname === '/resolve') return json({ kind: 'user', id: 9, username: 'Night Coast', followers_count: 12 });
    if (u.pathname === '/users/9/track_likes') {
      return u.searchParams.get('offset') ? json({ collection: [{ track: track(11) }], next_href: null })
        : json({ collection: [{ track: track(10) }, { playlist: {} }], next_href: 'https://api.test/users/9/track_likes?limit=200&offset=abc' });
    }
    return json({ collection: [] });
  }) as unknown as typeof fetch;
  return { fn, calls, rotate: (id: string) => { valid = id; } };
}

describe('soundcloud', () => {
  it('finds the client ID in the site scripts', async () => {
    expect(clientIdIn(`a?client_id=${ID1}&b`)).toBe(ID1);
    const s = fakeSite();
    expect(await findSoundCloudClientId(s.fn, 'https://site.test/')).toBe(ID2);
  });

  it('finds the client ID in the newer places the site keeps it', async () => {
    expect(clientIdIn(`window.__sc_hydration = [{"hydratable":"apiClient","data":{"id":"${ID1}","isExpiring":false}}]`)).toBe(ID1);
    expect(clientIdIn(`{"runtimeConfig":{"clientId":"${ID2}"}}`)).toBe(ID2);
    expect(clientIdIn(`e={clientId:'${ID1}'}`)).toBe(ID1);
    expect(clientIdIn('client_id is set later')).toBeNull();
    // A redirect to another page (e.g. the mobile site) with relative script addresses; a desktop browser name is sent.
    const sent: { url: string; ua?: string }[] = [];
    const fn = (async (input: string, init?: RequestInit) => {
      sent.push({ url: input, ua: (init?.headers as Record<string, string> | undefined)?.['User-Agent'] });
      const u = new URL(input);
      if (u.host === 'site.test') {
        const r = new Response("<script type='module' src='/_next/static/app.js?v=2'></script><script src=\"https://evil.test/x.js\"></script>");
        Object.defineProperty(r, 'url', { value: 'https://m.site.test/' });
        return r;
      }
      if (u.host === 'm.site.test' && u.pathname === '/_next/static/app.js') return new Response(`a.clientId="${ID1}"`);
      return new Response('nope', { status: 404 });
    }) as unknown as typeof fetch;
    // The fake hosts aren't SoundCloud's, so the relative script is skipped and the error says what was seen.
    await expect(findSoundCloudClientId(fn, 'https://site.test/')).rejects.toThrow(/page m\.site\.test, \d+ characters, 0 scripts checked/);
    expect(sent[0].ua).toMatch(/Windows NT/);
    const fn2 = (async (input: string) => {
      const u = new URL(input);
      if (u.host === 'soundcloud.com') {
        const r = new Response("<script type='module' src='/assets/app.js?v=2'></script>");
        Object.defineProperty(r, 'url', { value: 'https://m.soundcloud.com/' });
        return r;
      }
      if (input === 'https://m.soundcloud.com/assets/app.js?v=2') return new Response(`a.clientId="${ID2}"`);
      return new Response('nope', { status: 404 });
    }) as unknown as typeof fetch;
    expect(await findSoundCloudClientId(fn2, 'https://soundcloud.com')).toBe(ID2);
  });

  it('keeps only full songs, and finds a new client ID when the old one is refused', async () => {
    const s = fakeSite();
    const seen: string[] = [];
    const c = new SoundCloudClient({ fetch: s.fn, baseUrl: 'https://api.test', siteUrl: 'https://site.test/', clientId: ID1, onClientId: (id) => seen.push(id) });
    const page = await c.searchTracks('night');
    expect(page.items.map((t) => t.id)).toEqual(['soundcloud:1', 'soundcloud:4']);
    expect(page.next).toBe(20);
    expect(seen).toEqual([ID2]);
    expect(c.clientId).toBe(ID2);
  });

  it('reads playlists with bare song ids, in order, as an album', async () => {
    const s = fakeSite();
    const c = new SoundCloudClient({ fetch: s.fn, baseUrl: 'https://api.test', siteUrl: 'https://site.test/', clientId: ID2 });
    const { playlist, tracks } = await c.playlist(7);
    expect(playlist).toMatchObject({ title: 'Tide EP', isAlbum: true, trackCount: 3 });
    expect(tracks.map((t) => [t.sourceId, t.album, t.trackNo])).toEqual([['1', 'Tide EP', 1], ['5', 'Tide EP', 2], ['6', 'Tide EP', 3]]);
  });

  it('resolves profile links and pages through likes', async () => {
    const s = fakeSite();
    const c = new SoundCloudClient({ fetch: s.fn, baseUrl: 'https://api.test', siteUrl: 'https://site.test/', clientId: ID2 });
    expect(cleanSoundCloudLink('m.soundcloud.com/night-coast/')).toBe('https://soundcloud.com/night-coast');
    expect(cleanSoundCloudLink('https://example.com/x')).toBeNull();
    const user = await c.resolveProfile('soundcloud.com/night-coast');
    expect(user).toMatchObject({ id: 9, name: 'Night Coast', followers: 12 });
    expect((await c.userLikes(9)).map((t) => t.sourceId)).toEqual(['10', '11']);
  });

  it('follows share links (on.soundcloud.com) to the profile', async () => {
    const resolved: string[] = [];
    const page = (body: string, url: string, status = 200) => { const r = new Response(body, { status }); Object.defineProperty(r, 'url', { value: url }); return r; };
    const fn = (async (input: string) => {
      const u = new URL(input);
      if (u.host === 'on.soundcloud.com' && u.pathname === '/redir') return page('<html></html>', 'https://m.soundcloud.com/night-coast?ref=clipboard&p=i');
      if (u.host === 'on.soundcloud.com' && u.pathname === '/page') return page('<html><head><link rel="canonical" href="https://soundcloud.com/night-coast"></head></html>', input);
      if (u.host === 'on.soundcloud.com') return page('', input, 404);
      if (u.pathname === '/resolve') { resolved.push(u.searchParams.get('url')!); return json({ kind: 'user', id: 9, username: 'Night Coast' }); }
      return json({});
    }) as unknown as typeof fetch;
    const c = new SoundCloudClient({ fetch: fn, baseUrl: 'https://api.test', clientId: ID2 });
    expect(await c.resolveProfile('https://on.soundcloud.com/redir')).toMatchObject({ id: 9 });
    expect(await c.resolveProfile('on.soundcloud.com/page')).toMatchObject({ id: 9 });
    expect(resolved).toEqual(['https://soundcloud.com/night-coast', 'https://soundcloud.com/night-coast']);
    await expect(c.resolveProfile('https://on.soundcloud.com/gone')).rejects.toThrow(/expired/);
  });

  it('converts songs and picks the playable MP3', () => {
    const t = soundCloudToTrack(track(1, { publisher_metadata: { artist: 'Real Artist', album_title: 'Real Album' }, genre: 'House' }));
    expect(t).toMatchObject({ id: 'soundcloud:1', artist: 'Real Artist', album: 'Real Album', year: 2021, durationSec: 200, genre: 'House', artworkUrl: 'https://i1.sndcdn.com/artworks-1-t500x500.jpg' });
    expect(soundCloudArt(null)).toBeNull();
    expect(pickTranscoding(track(1, { media: { transcodings: [mp3('hls'), mp3('progressive')] } }))?.format?.protocol).toBe('hls'); // played through hls.js now
    expect(soundCloudPlayable(track(1, { duration: 30000, full_duration: 200000 }))).toBe(false);
    expect(soundCloudPlayable(track(1, { media: { transcodings: [{ url: 'x', format: { protocol: 'hls', mime_type: 'audio/ogg; codecs="opus"' } }] } }))).toBe(false);
    // "audio/mpegurl" is an HLS playlist type (adaptive AAC), not MP3.
    const abr = { url: 'https://sc.test/media/abr', format: { protocol: 'hls', mime_type: 'audio/mpegurl' }, preset: 'abr_sq' };
    expect(soundCloudPlayable(track(1, { media: { transcodings: [abr] } }))).toBe(false);
    expect(pickTranscoding(track(1, { media: { transcodings: [abr, mp3('hls')] } }))?.url).toBe('https://sc.test/media/hls');
    expect(pickTranscoding(track(1, { media: { transcodings: [{ url: 'y', format: { protocol: 'hls', mime_type: 'audio/mpeg; codecs=mp3' } }] } }))?.url).toBe('y');
    // SoundCloud's AAC streams (what most songs come in now): playable, 160 kbit/s first, over MP3.
    const aac = (preset: string) => ({ url: `https://sc.test/media/${preset}`, preset, format: { protocol: 'hls', mime_type: 'audio/mp4; codecs="mp4a.40.2"' } });
    expect(soundCloudPlayable(track(1, { media: { transcodings: [aac('aac_96k'), abr] } }))).toBe(true);
    expect(pickTranscoding(track(1, { media: { transcodings: [mp3('progressive'), aac('aac_96k'), aac('aac_160k'), abr] } }))?.url).toBe('https://sc.test/media/aac_160k');
    expect(soundCloudPlayable(track(1, { media: { transcodings: [{ ...aac('aac_160k'), snipped: true }] } }))).toBe(false);
  });
});

import { describe, it, expect } from 'vitest';
import { YOUTUBE_PLAYLIST_MAX, YouTubeClient, YouTubeError, parseIsoDuration, decodeHtmlEntities, songFromVideo, youtubeToTrack, isYouTubeTrack, youtubeThumbnail } from '../src/youtube';

type Call = { url: URL; headers: Record<string, string> };

function fakeFetch(handler: (u: URL) => { status?: number; body: unknown }) {
  const calls: Call[] = [];
  const f = (async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    const { status = 200, body } = handler(url);
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { f, calls };
}

const searchBody = {
  nextPageToken: 'NEXT',
  items: [
    { id: { videoId: 'a1' }, snippet: { title: 'Rock &amp; Roll Don&#39;t Stop', channelTitle: 'The Band - Topic', publishedAt: '2020-01-01T00:00:00Z', liveBroadcastContent: 'none', thumbnails: { default: { url: 'd.jpg' }, medium: { url: 'm.jpg' } } } },
    { id: { videoId: 'live1' }, snippet: { title: 'Live now', channelTitle: 'Radio', liveBroadcastContent: 'live' } },
    { id: { videoId: 'b2' }, snippet: { title: 'Caf&#233; &#x1F3B5;', channelTitle: 'Some Channel', thumbnails: {} } },
  ],
};

describe('YouTube helpers', () => {
  it('parses ISO 8601 durations', () => {
    expect(parseIsoDuration('PT3M21S')).toBe(201);
    expect(parseIsoDuration('PT1H2M3S')).toBe(3723);
    expect(parseIsoDuration('P1DT1S')).toBe(86401);
    expect(parseIsoDuration('PT45S')).toBe(45);
    expect(parseIsoDuration('P0D')).toBeNull();
    expect(parseIsoDuration('nonsense')).toBeNull();
    expect(parseIsoDuration(undefined)).toBeNull();
  });
  it('decodes HTML entities from search titles', () => {
    expect(decodeHtmlEntities('Rock &amp; Roll Don&#39;t &quot;x&quot; &#x1F3B5; &bogus;')).toBe('Rock & Roll Don\'t "x" 🎵 &bogus;');
  });
});

describe('YouTubeClient', () => {
  it('searches embeddable music videos and adds durations', async () => {
    const { f, calls } = fakeFetch((u) => u.pathname.endsWith('/search')
      ? { body: searchBody }
      : { body: { items: [{ id: 'a1', contentDetails: { duration: 'PT3M5S' } }, { id: 'b2', contentDetails: { duration: 'P0D' } }] } });
    const yt = new YouTubeClient({ apiKey: ' KEY ', headers: { 'X-Android-Package': 'pkg' } }, f);
    const page = await yt.search(' daft punk ', 'TOKEN', 10);

    expect(page.nextPageToken).toBe('NEXT');
    expect(page.items).toEqual([
      { videoId: 'a1', title: "Rock & Roll Don't Stop", artist: 'The Band', channelTitle: 'The Band - Topic', durationSec: 185, thumbnailUrl: 'm.jpg', publishedAt: '2020-01-01T00:00:00Z' },
      { videoId: 'b2', title: 'Café 🎵', artist: 'Some Channel', channelTitle: 'Some Channel', durationSec: null, thumbnailUrl: null, publishedAt: null },
    ]);
    const s = calls[0].url.searchParams;
    expect(Object.fromEntries(s)).toMatchObject({ part: 'snippet', type: 'video', videoCategoryId: '10', videoEmbeddable: 'true', q: 'daft punk', maxResults: '10', pageToken: 'TOKEN', key: 'KEY' });
    expect(calls[1].url.searchParams.get('id')).toBe('a1,b2'); // live result dropped before the durations call
    expect(calls.every((c) => c.headers['X-Android-Package'] === 'pkg')).toBe(true);
  });

  it('makes no request for an empty query and skips videos.list when nothing matched', async () => {
    const { f, calls } = fakeFetch(() => ({ body: { items: [] } }));
    const yt = new YouTubeClient({ apiKey: 'K' }, f);
    expect(await yt.search('   ')).toEqual({ items: [], nextPageToken: null });
    expect(calls).toHaveLength(0);
    expect(await yt.search('zzz')).toEqual({ items: [], nextPageToken: null });
    expect(calls).toHaveLength(1);
  });

  it('turns API errors into actionable messages', async () => {
    const err = (status: number, reason: string, message = 'x') => fakeFetch(() => ({ status, body: { error: { code: status, message, errors: [{ reason }] } } })).f;
    const run = (f: typeof fetch) => new YouTubeClient({ apiKey: 'K' }, f).test().catch((e: YouTubeError) => e);

    const quota = await run(err(403, 'quotaExceeded'));
    expect(quota).toBeInstanceOf(YouTubeError);
    expect(quota).toMatchObject({ status: 403, reason: 'quotaExceeded' });
    expect((quota as Error).message).toMatch(/quota used up/);
    expect(((await run(err(400, 'badRequest', 'API key not valid. Please pass a valid API key.'))) as Error).message).toMatch(/rejected the API key/);
    expect(((await run(err(403, 'accessNotConfigured'))) as Error).message).toMatch(/not enabled/);
    expect(((await run(err(403, 'forbidden'))) as Error).message).toMatch(/restricted/);
    expect(((await run(err(500, 'backendError', 'boom'))) as Error).message).toBe('YouTube API error 500: boom');

    const down = (async () => { throw new TypeError('network down'); }) as unknown as typeof fetch;
    expect(((await run(down)) as Error).message).toBe('Could not reach YouTube: network down');
  });

  it('requires a key', () => {
    expect(() => new YouTubeClient({ apiKey: '  ' })).toThrow(/required/);
  });
});

describe('YouTube albums and library songs', () => {
  it('searches albums (playlists) and strips the "Album - " prefix', async () => {
    const { f, calls } = fakeFetch(() => ({ body: { nextPageToken: 'P2', items: [
      { id: { playlistId: 'OLAK1' }, snippet: { title: 'Album - Blue &amp; Gold', channelTitle: 'Singer - Topic', thumbnails: { high: { url: 'h.jpg' } } } },
      { id: {}, snippet: { title: 'broken' } },
    ] } }));
    const page = await new YouTubeClient({ apiKey: 'K' }, f).searchAlbums('blue');
    expect(page).toEqual({ nextPageToken: 'P2', items: [{ playlistId: 'OLAK1', title: 'Blue & Gold', artist: 'Singer', channelTitle: 'Singer - Topic', thumbnailUrl: 'h.jpg' }] });
    expect(calls[0].url.searchParams.get('type')).toBe('playlist');
    expect(await new YouTubeClient({ apiKey: 'K' }, f).searchAlbums('  ')).toEqual({ items: [], nextPageToken: null });
  });

  it('lists album songs in order, skipping deleted and non-embeddable videos', async () => {
    const { f, calls } = fakeFetch((u) => {
      if (u.pathname.endsWith('/playlistItems')) {
        const second = u.searchParams.get('pageToken') === 'T2';
        return { body: second
          ? { items: [{ snippet: { title: 'Three', videoOwnerChannelTitle: 'Singer - Topic', resourceId: { videoId: 'v3' } } }] }
          : { nextPageToken: 'T2', items: [
            { snippet: { title: 'One', videoOwnerChannelTitle: 'Singer - Topic', resourceId: { videoId: 'v1' }, thumbnails: { medium: { url: 'm1' } } } },
            { snippet: { title: 'Deleted video', resourceId: { videoId: 'gone' } } },
            { snippet: { title: 'Two', videoOwnerChannelTitle: 'Singer - Topic', resourceId: { videoId: 'v2' } } },
          ] } };
      }
      return { body: { items: [
        { id: 'v1', contentDetails: { duration: 'PT3M' }, status: { embeddable: true } },
        { id: 'v2', contentDetails: { duration: 'PT2M' }, status: { embeddable: false } },
        { id: 'v3', contentDetails: { duration: 'PT1M' }, status: { embeddable: true } },
      ] } };
    });
    const songs = await new YouTubeClient({ apiKey: 'K' }, f).albumSongs('OLAK1');
    expect(songs.map((s) => [s.videoId, s.title, s.artist, s.durationSec])).toEqual([['v1', 'One', 'Singer', 180], ['v3', 'Three', 'Singer', 60]]);
    expect(calls.filter((c) => c.url.pathname.endsWith('/videos'))[0].url.searchParams.get('id')).toBe('v1,v2,v3');
  });

  it('reads every song of a long playlist (no 200 limit), up to the cap', async () => {
    const ids = Array.from({ length: 1000 }, (_, i) => `v${i}`);
    const { f, calls } = fakeFetch((u) => {
      if (u.pathname.endsWith('/playlistItems')) {
        const start = Number(u.searchParams.get('pageToken') ?? 0);
        const page = ids.slice(start, start + 50);
        return { body: { nextPageToken: start + 50 < ids.length ? String(start + 50) : undefined, items: page.map((id) => ({ snippet: { title: id, videoOwnerChannelTitle: 'Singer - Topic', resourceId: { videoId: id } } })) } };
      }
      return { body: { items: (u.searchParams.get('id') ?? '').split(',').map((id) => ({ id, contentDetails: { duration: 'PT3M' }, status: { embeddable: true } })) } };
    });
    const c = new YouTubeClient({ apiKey: 'K' }, f);
    expect((await c.albumSongs('PL1000')).length).toBe(1000);
    expect(calls.length).toBe(40);
    expect((await c.albumSongs('PL1000', 120)).map((s) => s.videoId)).toEqual(ids.slice(0, 120));
    expect(YOUTUBE_PLAYLIST_MAX).toBe(5000);
  });

  it('turns music video titles into song title and artist', () => {
    expect(songFromVideo('Hello', 'Adele - Topic')).toEqual({ title: 'Hello', artist: 'Adele' });
    expect(songFromVideo('Adele - Hello (Official Music Video)', 'AdeleVEVO')).toEqual({ title: 'Hello', artist: 'Adele' });
    expect(songFromVideo('Cool song [Lyrics]', 'Some Channel')).toEqual({ title: 'Cool song', artist: 'Some Channel' });
  });

  it('converts videos to library songs', () => {
    const v = { videoId: 'v1', title: 'One', artist: 'Singer', channelTitle: 'Singer - Topic', durationSec: 180, thumbnailUrl: null, publishedAt: '2019-05-01T00:00:00Z' };
    const single = youtubeToTrack(v);
    expect(single).toMatchObject({ id: 'youtube:v1', providerId: 'youtube', sourceId: 'v1', kind: 'streaming', title: 'One', artist: 'Singer', album: 'One', albumArtist: 'Singer', year: 2019, hasArtwork: true, format: 'youtube' });
    expect(isYouTubeTrack(single)).toBe(true);
    expect(youtubeToTrack(v, { title: 'Blue', artist: 'Singer', trackNo: 4 })).toMatchObject({ album: 'Blue', albumArtist: 'Singer', trackNo: 4 });
    expect(youtubeThumbnail('a b')).toBe('https://i.ytimg.com/vi/a%20b/mqdefault.jpg');
  });
});

describe('YouTube with Sign in with Google', () => {
  it('sends the access token instead of a key and reads the user\'s liked music and playlists', async () => {
    const { f, calls } = fakeFetch((u) => {
      if (u.pathname.endsWith('/videos') && u.searchParams.get('myRating') === 'like') {
        return u.searchParams.get('pageToken') ? { body: { items: [
          { id: 'v3', snippet: { title: 'Third', channelTitle: 'C - Topic', categoryId: '10' }, contentDetails: { duration: 'PT1M' }, status: { embeddable: true } },
        ] } } : { body: { nextPageToken: 'P2', items: [
          { id: 'v1', snippet: { title: 'Song', channelTitle: 'Artist - Topic', categoryId: '10' }, contentDetails: { duration: 'PT3M' }, status: { embeddable: true } },
          { id: 'cat', snippet: { title: 'Cat video', channelTitle: 'Pets', categoryId: '15' }, status: { embeddable: true } },
          { id: 'blocked', snippet: { title: 'No embed', channelTitle: 'X', categoryId: '10' }, status: { embeddable: false } },
        ] } };
      }
      if (u.pathname.endsWith('/playlists')) return { body: { items: [{ id: 'PL1', etag: 'e1', snippet: { title: 'Road trip' }, contentDetails: { itemCount: 2 } }] } };
      if (u.pathname.endsWith('/channels')) return { body: { items: [{ snippet: { title: 'Me &amp; Co' } }] } };
      return { status: 404, body: {} };
    });
    const c = new YouTubeClient({ token: async () => 'TOK' }, f);
    const liked = await c.likedMusic();
    expect(liked.map((v) => v.videoId)).toEqual(['v1', 'v3']);
    expect(liked[0]).toMatchObject({ title: 'Song', artist: 'Artist', durationSec: 180 });
    expect(await c.myPlaylists()).toEqual([{ id: 'PL1', title: 'Road trip', count: 2, etag: 'e1' }]);
    expect(await c.myChannel()).toBe('Me & Co');
    for (const call of calls) {
      expect(call.headers.Authorization).toBe('Bearer TOK');
      expect(call.url.searchParams.has('key')).toBe(false);
    }
  });

  it('says to sign in again when Google refuses the token', async () => {
    const { f } = fakeFetch(() => ({ status: 401, body: { error: { code: 401, message: 'Invalid Credentials', errors: [{ reason: 'authError' }] } } }));
    const c = new YouTubeClient({ token: async () => 'OLD' }, f);
    await expect(c.myPlaylists()).rejects.toThrow(/Sign in with Google again/);
  });
});

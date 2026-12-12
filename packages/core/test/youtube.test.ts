import { describe, it, expect } from 'vitest';
import { YouTubeClient, YouTubeError, parseIsoDuration, decodeHtmlEntities } from '../src/youtube';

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

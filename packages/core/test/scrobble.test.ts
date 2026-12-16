import { describe, expect, it } from 'vitest';
import { LastfmClient, ListenBrainzClient, ScrobbleError, flushScrobbles, lastfmSignature, makeScrobble, md5, LASTFM_MAX_AGE_SEC, librefmClient, LIBREFM_API, LIBREFM_AUTH_URL, LIBREFM_APP_KEY, type Scrobble } from '../src';

const play = (n: number, ts = 1_000_000 + n, pending: Scrobble['pending'] = ['lastfm', 'listenbrainz']): Scrobble =>
  ({ id: `p${n}`, artist: 'A', track: `T${n}`, album: null, albumArtist: null, durationSec: 200, timestamp: ts, pending });

describe('scrobbling', () => {
  it('signs Last.fm calls: sorted name+value, then the secret; format left out', () => {
    expect(lastfmSignature({ method: 'auth.getToken', api_key: 'k', format: 'json' }, 's')).toBe(md5('api_keykmethodauth.getTokens'));
  });

  it('cleans YouTube titles and needs an artist', () => {
    const s = makeScrobble({ title: 'Daft Punk - Get Lucky (Official Video)', artist: 'DaftPunkVEVO', album: 'Uploads', durationSec: 248.4 }, 1_700_000_000_500, ['lastfm'], true)!;
    expect(s).toMatchObject({ artist: 'Daft Punk', track: 'Get Lucky', album: null, durationSec: 248, timestamp: 1_700_000_000, pending: ['lastfm'] });
    expect(makeScrobble({ title: 'x', artist: 'Unknown Artist' }, 1, ['lastfm'])).toBeNull();
    expect(makeScrobble({ title: 'x', artist: 'y' }, 1, [])).toBeNull();
  });

  it('sends in batches, oldest first, and keeps what failed for later', async () => {
    const q = Array.from({ length: 120 }, (_, i) => play(i, 1_000_000 + 120 - i));
    const lf: number[] = [];
    let lbCalls = 0;
    const r = await flushScrobbles(q, {
      lastfm: async (p) => { lf.push(p.length); expect(p[0].timestamp).toBeLessThan(p[p.length - 1].timestamp); },
      listenbrainz: async () => { lbCalls++; throw new ScrobbleError('down', 'retry'); },
    }, 1_000_200);
    expect(lf).toEqual([50, 50, 20]);
    expect(lbCalls).toBe(1);
    expect(r.queue.length).toBe(120);
    expect(r.queue.every((s) => s.pending.join() === 'listenbrainz')).toBe(true);
    expect(r.sent).toEqual({ lastfm: 120 });
    expect(r.error).toBe('down');
  });

  it('signs out on an auth error, drops a rejected batch, and drops plays too old for Last.fm', async () => {
    const now = 10_000_000;
    const q = [play(1, now - LASTFM_MAX_AGE_SEC - 5, ['lastfm']), play(2, now - 10, ['lastfm', 'listenbrainz'])];
    const r = await flushScrobbles(q, {
      lastfm: async (p) => { expect(p.map((s) => s.id)).toEqual(['p2']); throw new ScrobbleError('bad', 'rejected'); },
      listenbrainz: async () => { throw new ScrobbleError('token', 'auth'); },
    }, now);
    expect(r.queue).toEqual([]);
    expect(r.signedOut).toEqual(['listenbrainz']);
  });

  it('talks to Last.fm and ListenBrainz the documented way', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fake = (body: unknown, status = 200) => (async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(body), { status });
    }) as unknown as typeof fetch;
    const lf = new LastfmClient({ apiKey: 'k', secret: 's', base: 'http://lf/' }, fake({ scrobbles: {} }));
    await lf.scrobble('SK', [play(1)]);
    const sent = new URLSearchParams(String(calls[0].init!.body));
    expect(sent.get('method')).toBe('track.scrobble');
    expect(sent.get('artist[0]')).toBe('A');
    expect(sent.get('timestamp[0]')).toBe('1000001');
    const sig = sent.get('api_sig');
    sent.delete('api_sig');
    expect(sig).toBe(lastfmSignature(Object.fromEntries(sent), 's'));

    await expect(new LastfmClient({ apiKey: 'k', secret: 's', base: 'http://lf/' }, fake({ error: 14, message: 'not authorized' }, 403)).getSession('t'))
      .rejects.toMatchObject({ kind: 'auth', code: 14 });

    const lb = new ListenBrainzClient({ token: 'tok', base: 'http://lb' }, fake({ status: 'ok' }));
    await lb.submit([play(1), play(2)]);
    const c = calls[calls.length - 1];
    expect(c.url).toBe('http://lb/1/submit-listens');
    expect((c.init!.headers as Record<string, string>).Authorization).toBe('Token tok');
    const body = JSON.parse(String(c.init!.body));
    expect(body.listen_type).toBe('import');
    expect(body.payload[0]).toMatchObject({ listened_at: 1_000_001, track_metadata: { artist_name: 'A', track_name: 'T1', additional_info: { duration_ms: 200_000 } } });
    await expect(new ListenBrainzClient({ token: 'x', base: 'http://lb' }, fake({}, 401)).validate()).rejects.toMatchObject({ kind: 'auth' });
  });
});

describe('Libre.fm', () => {
  it("uses Last.fm's API on libre.fm with Tunebridge's own key, and its own name in errors", async () => {
    const calls: string[] = [];
    const f = (async (url: string) => {
      calls.push(url);
      return new Response(JSON.stringify({ error: 10, message: 'Invalid API key' }));
    }) as unknown as typeof fetch;
    const c = librefmClient(f);
    expect(c.authUrl('T')).toBe(`${LIBREFM_AUTH_URL}?api_key=${LIBREFM_APP_KEY}&token=T`);
    await expect(c.getToken()).rejects.toThrow(/^Libre\.fm: Invalid API key/);
    expect(calls[0].startsWith(LIBREFM_API)).toBe(true);
  });

  it('is sent in batches and keeps plays older than 14 days (only Last.fm refuses those)', async () => {
    const now = 1_800_000_000;
    const old = makeScrobble({ title: 'Old', artist: 'A' }, (now - 20 * 86_400) * 1000, ['librefm', 'lastfm'])!;
    const sentLibre: string[] = [], sentLastfm: string[] = [];
    const r = await flushScrobbles([old], {
      librefm: async (p) => { sentLibre.push(...p.map((s) => s.track)); },
      lastfm: async (p) => { sentLastfm.push(...p.map((s) => s.track)); },
    }, now);
    expect(sentLibre).toEqual(['Old']);
    expect(sentLastfm).toEqual([]);
    expect(r.queue).toEqual([]);
  });
});

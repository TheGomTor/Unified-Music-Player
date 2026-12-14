import { describe, it, expect, vi } from 'vitest';
import { DeviceBackend, type DeviceDeps } from '../src/backend/device';
import { MemoryKV } from '../src/backend/kv';
import type { GoogleNative } from '../src/backend/native';

const video = (id: string, title: string) => ({ id, snippet: { title, channelTitle: 'Band - Topic', categoryId: '10' }, contentDetails: { duration: 'PT3M' }, status: { embeddable: true } });

function setup(opts: { liked: () => unknown[]; native?: Partial<GoogleNative> }) {
  const calls: string[] = [];
  const fetchImpl = (async (input: string) => {
    const u = new URL(input);
    calls.push(u.pathname + u.search);
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    if (u.pathname.endsWith('/videos') && u.searchParams.get('myRating')) return json({ items: opts.liked() });
    if (u.pathname.endsWith('/videos')) return json({ items: u.searchParams.get('id')!.split(',').map((id) => ({ id, contentDetails: { duration: 'PT2M' }, status: { embeddable: true } })) });
    if (u.pathname.endsWith('/playlists')) return json({ items: [{ id: 'PL1', etag: 'e1', snippet: { title: 'Road trip' }, contentDetails: { itemCount: 1 } }] });
    if (u.pathname.endsWith('/playlistItems')) return json({ items: [{ snippet: { title: 'Trip song', videoOwnerChannelTitle: 'Band - Topic', resourceId: { videoId: 'p1' } } }] });
    if (u.pathname.endsWith('/channels')) return json({ items: [{ snippet: { title: 'My channel' } }] });
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;
  const native: GoogleNative = {
    available: async () => ({ available: true }),
    authorize: async () => ({ token: 'TOK' }),
    ...opts.native,
  };
  const deps: DeviceDeps = {
    kv: new MemoryKV(), mediaLibrary: null, fetch: fetchImpl, googleNative: native, tidal: false,
    secrets: { get: async () => null, set: async () => {}, remove: async () => {} },
    localMediaUrl: (id) => id, localArtworkUrl: (id) => id, objectUrl: () => 'blob:x',
  };
  return { b: new DeviceBackend(deps), calls };
}

describe('Sign in with Google for YouTube', () => {
  it('imports only what the user picks; un-likes stay, re-importing a playlist updates it', async () => {
    let liked = [video('v1', 'First'), video('v2', 'Second')];
    const { b } = setup({ liked: () => liked });
    const r = await b.youtubeAccount.signIn();
    expect(r).toMatchObject({ ok: true, message: expect.stringContaining('My channel') });
    await new Promise((res) => setTimeout(res, 20));
    expect((await b.youtubeAccount.status())).toMatchObject({ signedIn: true, name: 'My channel', sync: { at: null } });
    expect((await b.likedSongs()).entries).toEqual([]);

    const choices = await b.youtubeAccount.importChoices();
    expect(choices.map((c) => [c.id, c.name, c.count])).toEqual([['liked', 'Liked music', null], ['PL1', 'Road trip', 1]]);
    expect(await b.youtubeAccount.importSelected(['liked', 'PL1'])).toEqual({ playlists: 1, likes: 2, skipped: [] });
    expect((await b.likedSongs()).entries.map((e) => e.trackId).sort()).toEqual(['youtube:v1', 'youtube:v2']);
    const pls = (await b.playlists()).playlists;
    expect(pls.map((p) => [p.name, p.source])).toEqual([['Road trip', { service: 'youtube', remoteId: 'PL1' }]]);

    // Un-like one here: importing liked music again doesn't undo it, and only adds new ones.
    await b.setTracksLiked(['youtube:v1'], false);
    liked = [video('v3', 'Third'), ...liked];
    await b.youtubeAccount.importSelected(['liked', 'PL1']);
    expect((await b.likedSongs()).entries.map((e) => e.trackId).sort()).toEqual(['youtube:v2', 'youtube:v3']);
    expect((await b.playlists()).playlists.map((p) => p.id)).toEqual([pls[0].id]);
  });

  it('shows the user signed out when Google no longer gives a token without asking', async () => {
    let silentOk = true;
    const { b } = setup({ liked: () => [], native: { authorize: async ({ interactive }) => {
      if (interactive || silentOk) return { token: 'TOK' };
      throw Object.assign(new Error('Sign in with Google again in Settings'), { code: 'NEEDS_SIGN_IN' });
    } } });
    await b.youtubeAccount.signIn();
    silentOk = false;
    await expect(b.youtubeAccount.importChoices()).rejects.toThrow(/Sign in with Google/);
    const st = await b.youtubeAccount.status();
    expect(st.signedIn).toBe(false);
  });

  it('explains when the phone has no Google Play services', async () => {
    const { b } = setup({ liked: () => [], native: { available: async () => ({ available: false }) } });
    expect(await b.youtubeAccount.signIn()).toEqual({ ok: false, message: expect.stringContaining('Google Play services') });
  });
});

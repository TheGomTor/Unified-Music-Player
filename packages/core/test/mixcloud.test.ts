import { describe, it, expect } from 'vitest';
import { MixcloudClient, isMixcloudTrack, mixcloudKey, mixcloudPlayable, mixcloudSourceId, mixcloudToTrack, mixcloudWidgetUrl, type MixcloudRawMix } from '../src/mixcloud';

const pics = { medium: 'https://p/m.jpg', large: 'https://p/l.jpg', extra_large: 'https://p/xl.jpg' };
const mix = (slug: string, extra: Partial<MixcloudRawMix> = {}): MixcloudRawMix => ({
  key: `/dj-sam/${slug}/`, name: `Mix ${slug}`, url: `https://www.mixcloud.com/dj-sam/${slug}/`, audio_length: 3725,
  created_time: '2022-03-04T10:00:00Z', tags: [{ name: 'House' }, { name: 'Deep House' }], pictures: pics,
  user: { key: '/dj-sam/', username: 'dj-sam', name: 'DJ Sam', pictures: { medium: 'https://p/u.jpg' } }, ...extra,
});

function fakeFetch(routes: Record<string, unknown>, seen: string[] = []): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const u = new URL(String(input));
    seen.push(u.pathname + u.search);
    const body = routes[u.pathname + (u.searchParams.get('type') ? `?${u.searchParams.get('type')}` : '')] ?? routes[u.pathname];
    if (body === undefined) return new Response('{}', { status: 404 });
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
}

describe('Mixcloud', () => {
  it('turns a mix key into a safe id and back', () => {
    expect(mixcloudSourceId('/dj-sam/late-night-01/')).toBe('dj-sam~late-night-01');
    expect(mixcloudKey('dj-sam~late-night-01')).toBe('/dj-sam/late-night-01/');
    expect(mixcloudSourceId('/dj-sam/')).toBeNull();
    expect(mixcloudSourceId('/a/b/c/')).toBeNull();
    expect(mixcloudSourceId('/a/<x>/')).toBeNull();
  });

  it('turns a mix into a track with cover, length, year and tags', () => {
    const t = mixcloudToTrack(mix('one'));
    expect(t).toMatchObject({ id: 'mixcloud:dj-sam~one', providerId: 'mixcloud', sourceId: 'dj-sam~one', title: 'Mix one', artist: 'DJ Sam', album: 'Mix one', durationSec: 3725, year: 2022, genre: 'House; Deep House', artworkUrl: 'https://p/xl.jpg', hasArtwork: true, format: 'mixcloud' });
    expect(isMixcloudTrack(t)).toBe(true);
  });

  it('leaves out Select / exclusive mixes', () => {
    expect(mixcloudPlayable(mix('a'))).toBe(true);
    expect(mixcloudPlayable(mix('b', { is_exclusive: true }))).toBe(false);
    expect(mixcloudPlayable(mix('c', { is_select: true }))).toBe(false);
    expect(mixcloudPlayable(mix('d', { key: '/only-user/' }))).toBe(false);
  });

  it('searches mixes and DJs, pages by 20, and reads a DJ and their uploads', async () => {
    const seen: string[] = [];
    const many = Array.from({ length: 20 }, (_, i) => mix(`m${i}`, i === 2 ? { is_exclusive: true } : {}));
    const c = new MixcloudClient({ baseUrl: 'https://api.test', fetch: fakeFetch({
      '/search/?cloudcast': { data: many, paging: { next: 'https://api.test/search/?offset=20' } },
      '/search/?user': { data: [{ key: '/dj-sam/', username: 'dj-sam', name: 'DJ Sam', follower_count: 12, cloudcast_count: 40, city: 'Leeds', country: 'United Kingdom', pictures: pics }] },
      '/dj-sam/': { key: '/dj-sam/', username: 'dj-sam', name: 'DJ Sam', pictures: pics },
      '/dj-sam/cloudcasts/': { data: [mix('x')], paging: {} },
    }, seen) });
    const r = await c.searchMixes('house');
    expect(r.items).toHaveLength(19);
    expect(r.next).toBe(20);
    expect(seen[0]).toBe('/search/?q=house&type=cloudcast&limit=20&offset=0');
    const users = await c.searchUsers('sam');
    expect(users.items[0]).toEqual({ username: 'dj-sam', name: 'DJ Sam', avatarUrl: 'https://p/xl.jpg', followers: 12, mixCount: 40, place: 'Leeds, United Kingdom', url: 'https://www.mixcloud.com/dj-sam/' });
    expect(users.next).toBeNull();
    expect((await c.user('dj-sam')).name).toBe('DJ Sam');
    const up = await c.userMixes('dj-sam');
    expect(up.items.map((t) => t.id)).toEqual(['mixcloud:dj-sam~x']);
    expect(up.next).toBeNull();
  });

  it('says plainly when Mixcloud refuses or is unreachable', async () => {
    const down = new MixcloudClient({ fetch: (async () => { throw new Error('offline'); }) as unknown as typeof fetch });
    await expect(down.searchMixes('x')).rejects.toThrow(/Couldn't reach Mixcloud/);
    const busy = new MixcloudClient({ fetch: (async () => new Response('{}', { status: 429 })) as unknown as typeof fetch });
    await expect(busy.searchMixes('x')).rejects.toThrow(/too many requests/);
  });

  it('builds the widget address for a mix', () => {
    const u = new URL(mixcloudWidgetUrl('dj-sam~one'));
    expect(u.origin + u.pathname).toBe('https://player-widget.mixcloud.com/');
    expect(u.searchParams.get('feed')).toBe('/dj-sam/one/');
    expect(u.searchParams.get('hide_cover')).toBe('1');
  });
});

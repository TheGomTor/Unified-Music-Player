import { describe, expect, it } from 'vitest';
import { cleanJellyfinUrl, embyServerInfo, jellyfinAuthHeader, JellyfinClient } from '../src/jellyfin';

describe('Jellyfin helpers', () => {
  it('cleans server addresses the way people type them', () => {
    expect(cleanJellyfinUrl('jellyfin.example.com')).toBe('https://jellyfin.example.com');
    expect(cleanJellyfinUrl('192.168.1.20:8096')).toBe('http://192.168.1.20:8096');
    expect(cleanJellyfinUrl('https://x.org/jf/web/index.html')).toBe('https://x.org/jf');
    expect(cleanJellyfinUrl('http://x.org:8096/')).toBe('http://x.org:8096');
    expect(cleanJellyfinUrl('ftp://x.org')).toBeNull();
    expect(cleanJellyfinUrl('  ')).toBeNull();
  });
  it('builds the MediaBrowser header, with the token once signed in', () => {
    expect(jellyfinAuthHeader({ deviceId: 'd1' })).toBe('MediaBrowser Client="Tunebridge", Device="Android", DeviceId="d1", Version="1.0"');
    expect(jellyfinAuthHeader({ deviceId: 'd"1', token: 't' })).toBe('MediaBrowser Client="Tunebridge", Device="Android", DeviceId="d1", Version="1.0", Token="t"');
  });
  it('pages through every song and skips non-audio items', async () => {
    const all = Array.from({ length: 5 }, (_, i) => ({ Id: `s${i}`, Name: `S${i}`, Type: i === 2 ? 'MusicVideo' : 'Audio' }));
    const seen: string[] = [];
    const f = (async (u: string) => {
      const p = new URL(u).searchParams; seen.push(p.get('StartIndex')!);
      const s = Number(p.get('StartIndex')), l = Number(p.get('Limit'));
      return new Response(JSON.stringify({ Items: all.slice(s, s + l), TotalRecordCount: all.length }));
    }) as typeof fetch;
    const c = new JellyfinClient({ url: 'http://j', token: 't', userId: 'u', deviceId: 'd', pageSize: 2 }, f);
    const ids: string[] = [];
    for await (const it of c.songs()) ids.push(it.Id);
    expect(ids).toEqual(['s0', 's1', 's3', 's4']);
    expect(seen).toEqual(['0', '2', '4']);
    expect(c.toRecord({ Id: 'x' })).toMatchObject({ title: 'Untitled', artist: 'Unknown Artist', album: 'Unknown Album', artworkRef: null, durationSec: null });
  });

  it('finds Emby at the typed address or under /emby, and stops at other answers', async () => {
    const asked: string[] = [];
    const f = (paths: Record<string, Response | (() => Response)>) => (async (u: string) => {
      asked.push(u); const r = paths[u]; return typeof r === 'function' ? r() : r ?? new Response('<html>', { status: 200 });
    }) as typeof fetch;
    expect(await embyServerInfo('http://e:8096', f({ 'http://e:8096/System/Info/Public': new Response(JSON.stringify({ ServerName: 'E', Version: '4.8' })) })))
      .toEqual({ url: 'http://e:8096', name: 'E', version: '4.8' });
    asked.length = 0;
    expect(await embyServerInfo('http://e:8096', f({ 'http://e:8096/emby/System/Info/Public': new Response(JSON.stringify({ ServerName: 'E', Version: '4.8' })) })))
      .toEqual({ url: 'http://e:8096/emby', name: 'E', version: '4.8' });
    expect(asked).toEqual(['http://e:8096/System/Info/Public', 'http://e:8096/emby/System/Info/Public']);
    await expect(embyServerInfo('http://e', f({ 'http://e/System/Info/Public': () => new Response('', { status: 401 }) }))).rejects.toThrow(/Emby refused/);
    await expect(embyServerInfo('http://e', f({}))).rejects.toThrow(/isn't an Emby server|not an Emby server/);
  });
});

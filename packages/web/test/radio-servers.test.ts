import { describe, it, expect, vi, beforeEach } from 'vitest';

describe('radio station servers', () => {
  beforeEach(() => {
    const m = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear() });
    vi.resetModules();
  });

  it('moves on from servers that fail, remembers the one that worked and learns the current list', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(url);
      const host = new URL(url).host;
      if (host === 'de1.api.radio-browser.info') throw new TypeError('Failed to fetch');
      if (url.endsWith('/json/servers')) return new Response(JSON.stringify([{ name: 'fi1.api.radio-browser.info' }, { name: 'bad.example.com' }]));
      return new Response(JSON.stringify([]));
    }));
    const { searchStations } = await import('../src/radio/api');
    expect(await searchStations({ name: 'jazz' })).toEqual([]);
    expect(calls[0]).toContain('de1.api.radio-browser.info');
    expect(calls[1]).toContain('de2.api.radio-browser.info/json/stations/search');
    expect(JSON.parse(localStorage.getItem('ump.radioServer.v1')!)).toBe('de2.api.radio-browser.info');
    await vi.waitFor(() => expect(JSON.parse(localStorage.getItem('ump.radioServers.v1') ?? '[]')).toEqual(['fi1.api.radio-browser.info']));
    calls.length = 0;
    await searchStations({ name: 'rock' });
    expect(calls[0]).toContain('de2.api.radio-browser.info'); // the one that worked, first
    vi.unstubAllGlobals();
  });
});

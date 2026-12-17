import { describe, expect, it } from 'vitest';
import { UPDATE_DOWNLOAD_PREFIX, UPDATE_RELEASES_URL } from '@ump/core';
import { checkForUpdate } from '../src/update/updates';

describe('checking for updates', () => {
  it('asks the public releases repo and offers the newest 1.x build', async () => {
    const asked: string[] = [];
    const fake = (async (url: string) => {
      asked.push(url);
      return new Response(JSON.stringify([{ tag_name: 'build-300', assets: [
        { name: 'Tunebridge-1.3.94.apk', browser_download_url: `${UPDATE_DOWNLOAD_PREFIX}build-300/Tunebridge-1.3.94.apk`, size: 5 },
        { name: 'Tunebridge-2.1.43.apk', browser_download_url: `${UPDATE_DOWNLOAD_PREFIX}build-300/Tunebridge-2.1.43.apk`, size: 6 },
      ] }]), { status: 200 });
    }) as unknown as typeof fetch;
    expect(await checkForUpdate(fake)).toMatchObject({ build: 300, version: '1.3.94' });
    expect(asked).toEqual([UPDATE_RELEASES_URL]);
  });

  it('reports a refused check instead of offering anything', async () => {
    const fake = (async () => new Response('{}', { status: 403 })) as unknown as typeof fetch;
    expect(await checkForUpdate(fake)).toBeNull();
  });
});

describe('update popup: Cancel skips that version', () => {
  it('remembers the skipped build so only a newer one asks again', async () => {
    const store = new Map<string, string>();
    const ls = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } };
    const prev = (globalThis as { localStorage?: unknown }).localStorage;
    (globalThis as { localStorage?: unknown }).localStorage = ls;
    try {
      const { skipVersion, skippedBuild } = await import('../src/update/updates');
      expect(skippedBuild()).toBe(0);
      skipVersion(292);
      expect(skippedBuild()).toBe(292);
      expect(293 > skippedBuild()).toBe(true); // a newer build opens the popup again
    } finally {
      (globalThis as { localStorage?: unknown }).localStorage = prev;
    }
  });
});

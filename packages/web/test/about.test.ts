import { describe, expect, it } from 'vitest';
import { editionName, splitAppVersion } from '../src/components/AboutCard';

describe('About Tunebridge', () => {
  it('splits the version the phone reports and names the edition', () => {
    expect(splitAppVersion('2.0.07 (build 164)')).toEqual({ version: '2.0.07', build: '164' });
    expect(splitAppVersion('1.2.58')).toEqual({ version: '1.2.58', build: null });
    expect(editionName(true)).toBe('Tunebridge 2 · personal edition');
    expect(editionName(false)).toBe('Tunebridge');
  });
});

describe('About › Connected services', () => {
  it('lists each service with its state', async () => {
    const { serviceLines } = await import('../src/components/AboutCard');
    const lines = serviceLines({
      spotify: { status: { clientId: 'x', signedIn: true, user: 'Bjorn', premium: true, appInstalled: null, sync: {} as never }, on: true },
      youtube: { keySaved: true, on: false, account: { available: true, signedIn: true, name: 'Me' } as never },
      subsonic: 'https://music.example.net/rest',
      scrobble: { lastfm: { user: 'lf', configured: true, waiting: false }, listenbrainz: { user: null }, includeSpotify: true, queued: 0, lastError: null } as never,
      radio: { stations: 2, podcasts: 1 },
    });
    expect(lines).toEqual([
      { name: 'Spotify', state: 'Signed in as Bjorn · Premium' },
      { name: 'YouTube', state: 'API key saved · signed in with Google as Me · switched off' },
      { name: 'Subsonic', state: 'Connected to music.example.net' },
      { name: 'Last.fm', state: 'Scrobbling as lf' },
      { name: 'ListenBrainz', state: 'Not connected' },
      { name: 'Radio & Podcasts', state: '2 stations · 1 podcast followed' },
    ]);
    // The computer version: no phone-only services, Subsonic is set on the server.
    expect(serviceLines({ radio: { stations: 0, podcasts: 0 } })).toEqual([{ name: 'Radio & Podcasts', state: 'Free, nothing followed yet' }]);
  });
});

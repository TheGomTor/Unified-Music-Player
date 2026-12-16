import { describe, expect, it } from 'vitest';
import { plainError, plainSongError, statusOf, songSourceOf } from '../src';

describe('plainError', () => {
  it('finds the status in the different wordings', () => {
    expect(statusOf('Jellyfin answered HTTP 401 for items')).toBe(401);
    expect(statusOf('Deezer error 503')).toBe(503);
    expect(statusOf('Subsonic HTTP 500 for getSong')).toBe(500);
    expect(statusOf('LRCLIB refused the lyrics (400)')).toBe(400);
    expect(statusOf('Song started in 12 s')).toBeNull();
  });

  it('turns an ended sign-in into a plain sentence with a Settings button', () => {
    const p = plainError('Jellyfin answered HTTP 401 for items');
    expect(p.text).toBe("Your Jellyfin sign-in has ended or isn't allowed any more. Sign in again in Settings.");
    expect(p.fix).toEqual({ kind: 'settings', card: 'jellyfin', label: 'Sign in again' });
    expect(plainError('Subsonic HTTP 401 for ping').text).toMatch(/^Your Subsonic server sign-in/);
  });

  it('says what to do for outages, limits, missing things and the network', () => {
    expect(plainError('Deezer error 503')).toMatchObject({ text: 'Deezer is having problems right now. Try again later.', fix: { kind: 'retry' } });
    expect(plainError('Plex answered HTTP 502').text).toMatch(/Check that it's switched on/);
    expect(plainError('Spotify says too many requests 429').text).toMatch(/too many requests/);
    expect(plainError('Audius answered 404').text).toBe("Audius couldn't find it. It may have been removed or moved.");
    expect(plainError(new TypeError('Failed to fetch')).text).toBe("Can't reach the internet right now. Check your connection and try again.");
    expect(plainError("Couldn't reach Funkwhale (timeout)").text).toMatch(/^Can't reach Funkwhale\. Check your internet, and that the server/);
    expect(plainError('MusicBrainz: invalid JSON response').text).toMatch(/couldn't read/);
  });

  it('leaves plain messages alone', () => {
    const msg = "Spotify won't let this account use the app yet. Add it in User Management.";
    expect(plainError(msg)).toEqual({ text: msg, changed: false });
    expect(plainError('').text).toMatch(/Something went wrong/);
  });
});

describe('plainSongError', () => {
  const generic = 'source unavailable or format not supported by this browser';
  it('explains by where the song comes from', () => {
    expect(songSourceOf('local')).toBe('phone');
    expect(plainSongError(generic, 'local', 'This phone')).toMatch(/moved or deleted/);
    expect(plainSongError(generic, 'jellyfin', 'Jellyfin')).toBe("Couldn't reach Jellyfin for this song. Check that the server is switched on and reachable.");
    expect(plainSongError(generic, 'soundcloud', 'SoundCloud')).toBe("SoundCloud wouldn't play this song right now.");
    expect(plainSongError(generic, 'radio', 'Radio')).toMatch(/isn't broadcasting/);
  });
  it("keeps a service's own explanation", () => {
    expect(plainSongError('TIDAL sent a 30-second preview', 'tidal', 'TIDAL')).toBe('TIDAL sent a 30-second preview');
    expect(plainSongError('SoundCloud answered 404', 'soundcloud', 'SoundCloud')).toMatch(/couldn't find it/);
  });
});

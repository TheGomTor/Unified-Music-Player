import { describe, expect, it } from 'vitest';
import { orderConnections, plexArtUrl, plexHeaders, plexServerOf, plexStreamUrl, plexToRecord } from '../src/plex';

describe('Plex helpers', () => {
  it('tries the home network first, then remote, then the relay', () => {
    const cs = [{ uri: 'r', local: false, relay: true }, { uri: 'w', local: false, relay: false }, { uri: 'l', local: true, relay: false }];
    expect(orderConnections(cs).map((c) => c.uri)).toEqual(['l', 'w', 'r']);
  });
  it('turns a Plex track into a library song', () => {
    const r = plexToRecord('srv', { ratingKey: '9', title: 'T', grandparentTitle: 'AA', parentTitle: 'Al', year: 2004, duration: 61500, Genre: [{ tag: 'Jazz' }, { tag: 'Soul' }], Media: [{ audioCodec: 'MP3', Part: [{ key: '/library/parts/1/2/f.mp3' }] }] });
    expect(r).toMatchObject({ providerId: 'plex', sourceId: 'srv.9', artist: 'AA', albumArtist: 'AA', album: 'Al', year: 2004, durationSec: 62, genre: 'Jazz; Soul', format: 'mp3', uri: '/library/parts/1/2/f.mp3', artworkRef: null });
    expect(plexToRecord('s', { ratingKey: '1' })).toMatchObject({ title: 'Untitled', artist: 'Unknown Artist', album: 'Unknown Album', albumArtist: null, uri: null });
    expect(plexServerOf('srv.9')).toBe('srv');
  });
  it('builds stream, cover and header values', () => {
    expect(plexStreamUrl('https://a.plex.direct:32400', 't k', '/library/parts/1/2/f.mp3')).toBe('https://a.plex.direct:32400/library/parts/1/2/f.mp3?X-Plex-Token=t%20k');
    expect(new URL(plexArtUrl('http://h', 't', '/library/metadata/5/thumb/1', 200)).searchParams.get('url')).toBe('/library/metadata/5/thumb/1');
    expect(plexHeaders({ clientId: 'c' }, 'tok')).toMatchObject({ 'X-Plex-Client-Identifier': 'c', 'X-Plex-Product': 'Tunebridge', 'X-Plex-Token': 'tok', Accept: 'application/json' });
  });
});

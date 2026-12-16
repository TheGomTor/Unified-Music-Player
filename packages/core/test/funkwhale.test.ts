import { describe, expect, it } from 'vitest';
import { cleanFunkwhaleUrl, funkwhaleAuthorizeUrl, funkwhaleStreamUrl, funkwhaleToRecord } from '../src/funkwhale';

describe('Funkwhale helpers', () => {
  it('cleans addresses to the server root', () => {
    expect(cleanFunkwhaleUrl('open.audio')).toBe('https://open.audio');
    expect(cleanFunkwhaleUrl('https://music.example.org/library/albums')).toBe('https://music.example.org');
    expect(cleanFunkwhaleUrl('192.168.1.5:5000')).toBe('http://192.168.1.5:5000');
    expect(cleanFunkwhaleUrl('ftp://x')).toBeNull();
    expect(cleanFunkwhaleUrl(' ')).toBeNull();
  });
  it('builds the sign-in page address with PKCE and the app redirect', () => {
    const u = new URL(funkwhaleAuthorizeUrl({ url: 'https://w.test', clientId: 'c', state: 's', challenge: 'ch' }));
    expect(u.pathname).toBe('/authorize');
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ response_type: 'code', client_id: 'c', redirect_uri: 'unifiedplayer://funkwhale-callback', scope: 'read', state: 's', code_challenge: 'ch', code_challenge_method: 'S256' });
  });
  it('reads songs from old and new servers and leaves out ones without an upload', () => {
    const r = funkwhaleToRecord('https://w.test', {
      id: 7, title: 'T', position: 3, disc_number: 2, artist_credit: [{ credit: 'A', joinphrase: ' feat. ' }, { credit: 'B' }],
      album: { title: 'Al', release_date: '2020-01-02', artist_credit: [{ credit: 'A' }], cover: { urls: { medium_square_crop: '/media/c.jpg' } } },
      uploads: [{ listen_url: '/api/v1/listen/x/?upload=y', duration: 181.6, extension: 'MP3' }], tags: ['Rock', 'Indie'],
    })!;
    expect(r).toMatchObject({ providerId: 'funkwhale', sourceId: '7', title: 'T', artist: 'A feat. B', albumArtist: 'A', album: 'Al', trackNo: 3, discNo: 2, year: 2020, genre: 'Rock; Indie', durationSec: 182, format: 'mp3', artworkRef: 'https://w.test/media/c.jpg', uri: '/api/v1/listen/x/?upload=y' });
    expect(funkwhaleToRecord('https://w.test', { id: 8, artist: { name: 'Old' }, uploads: [{ listen_url: '/l' }] })).toMatchObject({ artist: 'Old', album: 'Unknown Album', artworkRef: null });
    expect(funkwhaleToRecord('https://w.test', { id: 9, uploads: [] })).toBeNull();
    expect(funkwhaleStreamUrl('https://w.test', '/api/v1/listen/x/?upload=y', 'tok')).toBe('https://w.test/api/v1/listen/x/?upload=y&token=tok');
  });
});

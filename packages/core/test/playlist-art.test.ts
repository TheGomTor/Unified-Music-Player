import { describe, it, expect } from 'vitest';
import { playlistArt, PlaylistStore, type Track } from '../src';

let n = 0;
const t = (album: string, genre: string | null, art = true, artist = 'A'): Track => ({
  id: `mock:${++n}`, providerId: 'mock', sourceId: String(n), kind: 'streaming', title: `S${n}`, artist, album, genre, durationSec: 60, hasArtwork: art,
});
const albums = (a: { covers: Track[] }) => a.covers.map((c) => c.album);

describe('playlistArt', () => {
  it('uses covers from the most common genre, one per album, in playlist order', () => {
    const list = [t('R1', 'Rock'), t('J1', 'Jazz'), t('J1', 'jazz'), t('J2', 'Jazz; Swing'), t('J3', 'Jazz/Bop'), t('R2', 'Rock'), t('J4', 'JAZZ'), t('J5', 'Jazz')];
    const a = playlistArt(list);
    expect(a.genre).toBe('Jazz');
    expect(albums(a)).toEqual(['J1', 'J2', 'J3', 'J4']);
  });

  it('breaks genre ties by first appearance and skips songs without art', () => {
    const a = playlistArt([t('P1', 'Pop', false), t('R1', 'Rock'), t('P2', 'Pop'), t('R2', 'Rock')]);
    expect(a.genre).toBe('Pop');
    expect(albums(a)).toEqual(['P2']); // fewer than 4 albums: the UI shows this one cover
  });

  it('falls back to every song when no genre is tagged or the genre has no covers', () => {
    expect(playlistArt([t('X', null), null, t('Y', null), t('X', null)])).toMatchObject({ genre: null });
    expect(albums(playlistArt([t('X', null), t('Y', null)]))).toEqual(['X', 'Y']);
    const noArt = playlistArt([t('G', 'Metal', false), t('G2', 'Metal', false), t('Z', null)]);
    expect(noArt.genre).toBe('Metal');
    expect(albums(noArt)).toEqual(['Z']);
    expect(playlistArt([])).toEqual({ genre: null, covers: [] });
  });

  it('is part of PlaylistStore summaries and follows changes', () => {
    const songs = [t('A1', 'Folk'), t('A2', 'Folk'), t('B1', 'Dub')];
    const byId = new Map(songs.map((s) => [s.id, s]));
    const store = new PlaylistStore((ids) => new Map(ids.flatMap((id) => (byId.has(id) ? [[id, byId.get(id)!] as const] : []))));
    const p = store.create('Mix', [songs[2].id, songs[0].id]);
    expect(albums(store.list()[0].art!)).toEqual(['B1']); // Dub first appears first: tie goes to it
    store.append(p.id, [songs[1].id]);
    expect(store.list()[0].art).toMatchObject({ genre: 'Folk' });
    expect(albums(store.list()[0].art!)).toEqual(['A1', 'A2']);
  });
});

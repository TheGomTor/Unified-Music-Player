import { describe, it, expect } from 'vitest';
import { parseOnAir, nowShowing, pushOnAir } from '../src/stations';

describe('song on air', () => {
  it('splits "Artist - Song" and keeps single names', () => {
    expect(parseOnAir('Toto - Africa', '', 5)).toEqual({ artist: 'Toto', title: 'Africa', at: 5 });
    expect(parseOnAir('  Jacaranda   Breakfast ')).toEqual({ artist: '', title: 'Jacaranda Breakfast', at: 0 });
    expect(parseOnAir('Earth, Wind & Fire – September')?.artist).toBe('Earth, Wind & Fire');
    expect(parseOnAir('a-ha - Take On Me')).toEqual({ artist: 'a-ha', title: 'Take On Me', at: 0 });
  });
  it('drops empty, dashes, web addresses and the station\'s own name', () => {
    expect(parseOnAir('')).toBeNull();
    expect(parseOnAir(' - ')).toBeNull();
    expect(parseOnAir('https://jacarandafm.com')).toBeNull();
    expect(parseOnAir('Jacaranda FM', 'JacarandaFM')).toBeNull();
    expect(parseOnAir('Artist - ')).toEqual({ artist: '', title: 'Artist -', at: 0 });
  });
  it('shows the song with the station after the artist', () => {
    const st = { title: 'Jacaranda FM', artist: 'South Africa', providerId: 'radio' };
    expect(nowShowing(st, { artist: 'Toto', title: 'Africa', at: 0 })).toEqual({ title: 'Africa', artist: 'Toto · Jacaranda FM' });
    expect(nowShowing(st, { artist: '', title: 'News', at: 0 })).toEqual({ title: 'News', artist: 'Jacaranda FM' });
    expect(nowShowing(st, null)).toEqual({ title: 'Jacaranda FM', artist: 'South Africa' });
    expect(nowShowing({ title: 'S', artist: 'A', providerId: 'local' }, { artist: 'X', title: 'Y', at: 0 })).toEqual({ title: 'S', artist: 'A' });
  });
  it('keeps the last 20 songs, newest first, once each', () => {
    let l = pushOnAir([], { artist: 'A', title: '1', at: 1 });
    l = pushOnAir(l, { artist: 'A', title: '1', at: 2 });
    expect(l).toHaveLength(1);
    l = pushOnAir(l, { artist: 'B', title: '2', at: 3 });
    l = pushOnAir(l, { artist: 'a', title: '1', at: 4 });
    expect(l.map((x) => x.title)).toEqual(['1', '2']);
    for (let i = 0; i < 30; i++) l = pushOnAir(l, { artist: 'C', title: `${i}`, at: i });
    expect(l).toHaveLength(20);
  });
});

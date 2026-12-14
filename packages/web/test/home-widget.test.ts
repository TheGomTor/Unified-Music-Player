import { describe, expect, it } from 'vitest';
import type { Track } from '@ump/core';
import { argb, widgetState } from '../src/player/homeWidget';

const track = { id: 'local:1', title: 'Song', artist: 'Band', album: 'A', durationSec: 200 } as unknown as Track;
const engine = (status: string, currentTime = 0, duration: number | null = null) =>
  ({ status, currentTime, duration }) as never;

describe('home-screen widget state', () => {
  it('shows the song, playing state, like and progress', () => {
    const s = widgetState({ current: track, engine: engine('playing', 12.4, 180) }, true, { r: 255, g: 0, b: 128 });
    expect(s).toEqual({ hasTrack: true, title: 'Song', artist: 'Band', playing: true, liked: true,
      color: argb({ r: 255, g: 0, b: 128 }), position: 12400, duration: 180000, ytPlay: false, ytNext: false, ytPrev: false });
    expect(widgetState({ current: track, engine: engine('paused') }, false, { r: 0, g: 0, b: 0 }, { play: true, next: false, previous: true }))
      .toMatchObject({ ytPlay: true, ytNext: false, ytPrev: true });
    // Loading counts as playing (shows pause); paused doesn't.
    expect(widgetState({ current: track, engine: engine('loading') }, false, { r: 0, g: 0, b: 0 }).playing).toBe(true);
    expect(widgetState({ current: track, engine: engine('paused') }, false, { r: 0, g: 0, b: 0 }).playing).toBe(false);
    // Before the audio knows the length, the song's own length is used.
    expect(widgetState({ current: track, engine: engine('paused') }, false, { r: 0, g: 0, b: 0 }).duration).toBe(200000);
  });

  it('shows an empty widget without a song', () => {
    const s = widgetState({ current: null, engine: engine('playing') }, true, { r: 1, g: 2, b: 3 });
    expect(s.hasTrack).toBe(false);
    expect(s.playing).toBe(false);
    expect(s.liked).toBe(false);
  });

  it('packs the colour the way Android stores it', () => {
    expect(argb({ r: 0x8b, g: 0x5c, b: 0xf6 }) >>> 0).toBe(0xff8b5cf6);
    expect(argb({ r: 0x8b, g: 0x5c, b: 0xf6 })).toBeLessThan(0); // signed 32-bit, like Java's int
  });
});

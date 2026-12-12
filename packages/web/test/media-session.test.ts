import { describe, it, expect } from 'vitest';
import { createPlaybackStateGate, NONE_HOLD_MS } from '../src/player/mediaSession';

function clock() {
  let t = 1000;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let ids = 0;
  return {
    now: () => t,
    setTimeout: (fn: () => void, ms: number) => { const id = ++ids; timers.push({ at: t + ms, fn, id }); return id; },
    clearTimeout: (h: unknown) => { const i = timers.findIndex((x) => x.id === h); if (i >= 0) timers.splice(i, 1); },
    advance(ms: number) {
      t += ms;
      for (const x of timers.filter((x) => x.at <= t)) { timers.splice(timers.indexOf(x), 1); x.fn(); }
    },
  };
}

describe('playback state gate (Android foreground-service crash guard)', () => {
  it('holds back "none" right after "playing" so the service can start', () => {
    const c = clock();
    const sent: string[] = [];
    const set = createPlaybackStateGate((s) => sent.push(s), c);
    set('playing');
    set('none'); // e.g. the first song failed to load
    expect(sent).toEqual(['playing']);
    c.advance(NONE_HOLD_MS - 1);
    expect(sent).toEqual(['playing']);
    c.advance(1);
    expect(sent).toEqual(['playing', 'none']);
  });

  it('drops a held "none" when playback resumes, and doesn\'t resend repeated states', () => {
    const c = clock();
    const sent: string[] = [];
    const set = createPlaybackStateGate((s) => sent.push(s), c);
    set('playing'); set('playing'); set('none');
    c.advance(500);
    set('playing');
    c.advance(NONE_HOLD_MS * 2);
    expect(sent).toEqual(['playing']);
    set('paused'); set('paused');
    expect(sent).toEqual(['playing', 'paused']);
  });

  it('sends "none" at once when playback started long ago', () => {
    const c = clock();
    const sent: string[] = [];
    const set = createPlaybackStateGate((s) => sent.push(s), c);
    set('playing');
    c.advance(NONE_HOLD_MS + 10);
    set('paused'); set('none');
    expect(sent).toEqual(['playing', 'paused', 'none']);
  });
});

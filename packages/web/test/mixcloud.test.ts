import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Track } from '@ump/core';

const ORIGIN = 'https://player-widget.mixcloud.com';
const mix: Track = { id: 'mixcloud:dj-sam~one', providerId: 'mixcloud', sourceId: 'dj-sam~one', kind: 'streaming', title: 'One', artist: 'DJ Sam', album: 'One', durationSec: 3600, hasArtwork: true };
const widget = (o: Record<string, unknown>) => JSON.stringify({ mixcloud: 'playerWidget', ...o });

describe('Mixcloud widget player', () => {
  let listener: ((e: unknown) => void) | null;
  let posted: unknown[];
  let frameWin: { postMessage: (m: unknown, o: string) => void };
  let frame: { src: string; contentWindow: typeof frameWin; style: Record<string, string> };

  beforeEach(() => {
    vi.resetModules();
    listener = null; posted = [];
    frameWin = { postMessage: (m, o) => { expect(o).toBe(ORIGIN); posted.push(JSON.parse(String(m))); } };
    const el = () => ({ className: '', style: {} as Record<string, string>, classList: { toggle() {} }, appendChild() {}, remove() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }) });
    vi.stubGlobal('window', { addEventListener: (_: string, l: (e: unknown) => void) => { listener = l; }, removeEventListener() {} });
    vi.stubGlobal('document', { createElement: (tag: string) => tag === 'iframe' ? (frame = { src: '', contentWindow: frameWin, style: {} }) : el(), body: { appendChild() {} } });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.stubGlobal('localStorage', { getItem: () => null, setItem() {} });
  });

  async function setup(startAt?: number) {
    const { MixcloudWidgetPlayer } = await import('../src/mixcloud/widgetPlayer');
    const p = new MixcloudWidgetPlayer(() => true);
    const states: Record<string, unknown>[] = []; let ended = 0; const errors: string[] = [];
    p.load(mix, { autoplay: true, startAt }, { state: (s) => states.push(s), ended: () => { ended++; }, error: (m) => errors.push(m) });
    const msg = (data: unknown, origin = ORIGIN, source: unknown = frameWin) => listener!({ origin, source, data });
    const methods = () => posted.filter((m) => (m as { type: string }).type === 'method').map((m) => (m as { data: { methodName: string; args: unknown[] } }).data);
    return { p, states, errors, msg, methods, ended: () => ended };
  }

  it('loads the mix in the widget, asks for its API, then plays and follows its events', async () => {
    const { states, msg, methods, ended } = await setup();
    expect(frame.src).toContain(`${ORIGIN}/?feed=%2Fdj-sam%2Fone%2F`);
    msg(widget({ type: 'ready' }));
    expect(posted).toContainEqual({ type: 'getApi' });
    msg(widget({ type: 'api' }));
    expect(methods().map((m) => m.methodName)).toEqual(expect.arrayContaining(['setVolume', 'getDuration', 'play']));
    msg(widget({ type: 'event', data: { eventName: 'play', args: [] } }));
    msg(widget({ type: 'event', data: { eventName: 'progress', args: [42, 3600] } }));
    expect(states.at(-1)).toEqual({ currentTime: 42, duration: 3600 });
    expect(states.some((s) => s.status === 'playing')).toBe(true);
    msg(widget({ type: 'event', data: { eventName: 'ended', args: [] } }));
    expect(ended()).toBe(1);
  });

  it('starts a mix where it was left, and seeks and pauses through the widget', async () => {
    const { p, msg, methods } = await setup(1234.7);
    msg(widget({ type: 'api' }));
    expect(methods().find((m) => m.methodName === 'seek')?.args).toEqual([1234]);
    p.seek(99.5);
    expect(methods().at(-1)).toMatchObject({ methodName: 'seek', args: [99] });
    p.pause();
    expect(methods().at(-1)).toMatchObject({ methodName: 'pause' });
  });

  it('ignores messages from anywhere else, and fails a mix that never loads', async () => {
    vi.useFakeTimers();
    try {
      const { states, errors, msg } = await setup();
      const before = states.length;
      msg(widget({ type: 'api' }), 'https://evil.example');
      msg(widget({ type: 'api' }), ORIGIN, {});
      msg('{"not":"widget"}');
      expect(states.length).toBe(before);
      vi.advanceTimersByTime(20000);
      expect(errors[0]).toMatch(/didn't load this mix/);
    } finally { vi.useRealTimers(); }
  });

  it('an end before anything was heard is an error, not the end of the mix', async () => {
    const { errors, msg, ended } = await setup();
    msg(widget({ type: 'api' }));
    msg(widget({ type: 'event', data: { eventName: 'ended', args: [] } }));
    expect(ended()).toBe(0);
    expect(errors[0]).toMatch(/stopped before/);
  });
});

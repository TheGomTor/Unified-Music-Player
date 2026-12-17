import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Track } from '@ump/core';
import { YTState, type YTPlayer, type YTPlayerOptions } from '../src/youtube/iframeApi';

// A stand-in for YouTube's IFrame player: it only reports a state when the state changes.
let fake: YTPlayer & { state: number; opts: YTPlayerOptions; setState(s: number): void };
vi.mock('../src/youtube/iframeApi', async (orig) => ({
  ...(await orig<typeof import('../src/youtube/iframeApi')>()),
  loadYouTubeApi: async () => ({
    Player: class {
      constructor(_el: unknown, opts: YTPlayerOptions) {
        fake = {
          state: YTState.UNSTARTED, opts,
          setState(s: number) { if (s === this.state) return; this.state = s; opts.events?.onStateChange?.({ data: s, target: this }); },
          loadVideoById() { this.setState(YTState.PLAYING); }, cueVideoById() { this.setState(YTState.CUED); },
          playVideo() { this.setState(YTState.PLAYING); }, pauseVideo() { this.setState(YTState.PAUSED); }, stopVideo() {},
          seekTo() {}, getCurrentTime: () => 0, getDuration: () => 100, setVolume() {}, mute() {}, unMute() {},
          getPlayerState() { return this.state; }, destroy() {},
        };
        queueMicrotask(() => opts.events?.onReady?.({ target: fake }));
      }
    },
  }),
}));
const { YouTubeExternalPlayer } = await import('../src/youtube/externalPlayer');

const el = () => ({ style: {}, appendChild() {}, firstElementChild: {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }) });
beforeEach(() => {
  Object.assign(globalThis, {
    document: { createElement: el, body: { appendChild() {} } },
    location: { origin: 'https://localhost' },
    requestAnimationFrame: () => 0, cancelAnimationFrame() {},
  });
});
const flush = () => new Promise((r) => setTimeout(r, 0));
const yt: Track = { id: 'youtube:v1', providerId: 'youtube', sourceId: 'v1', kind: 'streaming', title: 'T', artist: 'A', album: 'B', durationSec: 100, hasArtwork: false };

describe('YouTube player state', () => {
  it("doesn't stay on loading when the video moves between Now Playing and the mini player", async () => {
    const p = new YouTubeExternalPlayer(() => false);
    const states: string[] = [];
    p.attach(el() as unknown as HTMLElement);
    p.load(yt, { autoplay: true }, { state: (s) => { if (s.status) states.push(s.status); }, ended() {}, error() {} });
    await flush();
    expect(states.at(-1)).toBe('playing');
    // Now Playing closes and the mini player takes over in the same moment; the video never stops.
    p.attach(null);
    p.attach(el() as unknown as HTMLElement);
    await flush();
    expect(states.at(-1)).toBe('playing');
  });

  it('Tunebridge 2: keeps playing with the app hidden, and plays on if YouTube pauses it by itself', async () => {
    let hidden = false;
    const p = new YouTubeExternalPlayer(() => hidden);
    p.backgroundPlay = true;
    const states: string[] = [];
    p.attach(el() as unknown as HTMLElement);
    p.load(yt, { autoplay: true }, { state: (s) => { if (s.status) states.push(s.status); }, ended() {}, error() {} });
    await flush();
    hidden = true;
    p.appHidden();
    expect(fake.state).toBe(YTState.PLAYING);
    fake.setState(YTState.PAUSED); // YouTube pausing on its own in the background
    await new Promise((r) => setTimeout(r, 350));
    expect(fake.state).toBe(YTState.PLAYING);
    expect(states.at(-1)).toBe('playing');
    // A pause asked for (e.g. from the lock screen) stays paused.
    p.pause();
    await new Promise((r) => setTimeout(r, 350));
    expect(fake.state).toBe(YTState.PAUSED);
    expect(states.at(-1)).toBe('paused');
  });

  it('stops a skipped video that YouTube starts anyway after the stop', async () => {
    const p = new YouTubeExternalPlayer(() => false);
    p.attach(el() as unknown as HTMLElement);
    p.load(yt, { autoplay: true }, { state() {}, ended() {}, error() {} });
    await flush();
    p.stop(); // the queue moved on while the video was still loading
    fake.setState(YTState.BUFFERING);
    fake.setState(YTState.PLAYING); // YouTube starts it anyway
    expect(fake.state).toBe(YTState.PAUSED);
  });
});

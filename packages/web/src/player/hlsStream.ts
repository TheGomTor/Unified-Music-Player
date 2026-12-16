import type { AudioLike, EngineOptions } from './engine';
import { logWarn } from '../log/errorLog';

/**
 * HLS lists (SoundCloud's AAC streams, served same-origin by the phone at /_ump_sc_/<id>.m3u8) played in our own
 * <audio> through hls.js (Media Source Extensions), so EQ, crossfade, levelling and the visualizer still work.
 * hls.js is loaded only when needed (Tunebridge 2's SoundCloud), and started early so it's ready before the first song.
 */
import type HlsType from 'hls.js';
import type { FetchLoader as FetchLoaderType } from 'hls.js';

// The light build (no subtitles/DRM) has no type file of its own; it's the same API as the full one.
type HlsModule = { default: typeof HlsType; FetchLoader?: typeof FetchLoaderType; fetchSupported?: () => boolean };
let mod: Promise<HlsModule> | null = null;
let loaded: HlsModule | null = null;

export function preloadHls(): Promise<HlsModule> {
  // @ts-expect-error: 'hls.js/light' ships without its own .d.ts (types come from 'hls.js' above)
  mod ??= (import('hls.js/light') as Promise<HlsModule>).then((m) => (loaded = m));
  return mod;
}

export const isHlsUrl = (url: string) => /\.m3u8$/i.test(url.split(/[?#]/)[0]);

/** The engine's attachStream for HLS lists. */
export function hlsAttacher(): NonNullable<EngineOptions['attachStream']> {
  return (el: AudioLike, url: string) => {
    if (!isHlsUrl(url) || typeof HTMLMediaElement === 'undefined' || !(el instanceof HTMLMediaElement)) return null;
    let gone = false;
    let hls: HlsType | null = null;
    const fail = (why: string) => {
      if (gone) return;
      logWarn('playback', `HLS stream: ${why}`, url);
      hls?.destroy(); hls = null;
      // A real media error on the element, so the player skips the song like any other that fails.
      el.src = 'about:invalid#hls-failed';
      el.load();
    };
    // Started at once when hls.js is already loaded (it's loaded early), so the source is set before the player's
    // play request: set later, it cancelled that request (AbortError) and the song stayed silent.
    const start = ({ default: Hls, FetchLoader, fetchSupported }: HlsModule) => {
      if (gone) return;
      if (!Hls.isSupported()) {
        // No Media Source Extensions: let the element try the list itself.
        el.src = url; el.load();
        return;
      }
      // A start position set before the stream was attached (resuming a song) is kept.
      const startAt = el.currentTime > 0 ? el.currentTime : -1;
      // fetch, not hls.js's default XMLHttpRequest: in the Android WebView, XHRs for the parts the phone serves
      // failed with status 0 while a plain fetch of the same part got all of it.
      const useFetch = !!FetchLoader && (fetchSupported?.() ?? typeof fetch === 'function');
      const h = new Hls({ startPosition: startAt, maxBufferLength: 30, enableWorker: true, ...(useFetch ? { loader: FetchLoader } : {}) });
      hls = h;
      h.on(Hls.Events.ERROR, (_e, d) => {
        if (!d.fatal) return;
        fail(describeHlsError(d));
        // Ask for the failed part once more outside hls.js, to see what the phone answers.
        const partUrl = d.frag?.url;
        if (partUrl) void probePart(partUrl).then((r) => logWarn('playback', `HLS stream: asking for the failed part again: ${r}`, url));
      });
      h.attachMedia(el);
      h.loadSource(url);
    };
    if (loaded) start(loaded);
    else void preloadHls().then(start, (e: Error) => fail(`couldn't load the HLS player (${e.message})`));
    return () => { gone = true; hls?.destroy(); hls = null; };
  };
}

/** A fatal hls.js error in words: what failed, which part of the list and what the phone answered. */
export function describeHlsError(d: {
  type: string; details: string; frag?: { url?: string; sn?: number | string } | null;
  response?: { code?: number; text?: string } | null; reason?: string; error?: Error;
}): string {
  const bits = [`${d.type}: ${d.details}`];
  const part = d.frag?.url?.split(/[?#]/)[0].split('/').pop();
  if (d.frag) bits.push(d.frag.sn === 'initSegment' ? `start part ${part ?? ''}`.trim() : `part ${part ?? d.frag.sn}`);
  if (d.response && d.response.code !== undefined) bits.push(d.response.code === 0 ? 'no answer (connection failed)' : `answered ${d.response.code}${d.response.text ? ' ' + d.response.text : ''}`);
  if (d.reason) bits.push(d.reason);
  else if (d.error?.message && !bits.some((b) => b.includes(d.error!.message))) bits.push(d.error.message);
  return bits.join(' · ');
}

/** What a plain request for a stream part gets: status, type and size, or the error. */
export async function probePart(partUrl: string, fetchFn: typeof fetch = (...a) => fetch(...a)): Promise<string> {
  try {
    const res = await fetchFn(partUrl, { cache: 'no-store' });
    const buf = await res.arrayBuffer();
    return `${res.status} ${res.headers.get('content-type') ?? 'no type'}, ${buf.byteLength} bytes (said ${res.headers.get('content-length') ?? 'no length'})`;
  } catch (e) {
    return `failed: ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`;
  }
}

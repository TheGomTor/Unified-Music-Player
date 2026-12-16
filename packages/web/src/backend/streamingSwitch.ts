/**
 * On/off switches for set-up streaming services (Settings). Off hides the service's menu tab and Search section and
 * skips its automatic library import; its key / sign-in and saved songs stay. Stored in localStorage, on by default.
 */
import { SOUNDCLOUD_ENABLED, TIDAL_ENABLED } from './features';

export type StreamingService = 'youtube' | 'spotify' | 'tidal' | 'soundcloud' | 'audius' | 'mixcloud';

const KEY = 'ump.streamingOn.v1';
const listeners = new Set<() => void>();

function read(): Partial<Record<StreamingService, boolean>> {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { return {}; }
}

export function isStreamingOn(s: StreamingService): boolean {
  if (s === 'tidal' && !TIDAL_ENABLED) return false; // paused: its songs stay hidden
  if (s === 'soundcloud' && !SOUNDCLOUD_ENABLED) return false; // Tunebridge 2 only
  return read()[s] !== false;
}

export function setStreamingOn(s: StreamingService, on: boolean) {
  try { localStorage.setItem(KEY, JSON.stringify({ ...read(), [s]: on })); } catch { /* storage unavailable */ }
  for (const l of listeners) l();
}

export function subscribeStreamingOn(cb: () => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

/** Services switched off (their provider ids are the same: "youtube", "spotify", "tidal"). */
export function streamingOff(): StreamingService[] {
  return (['youtube', 'spotify', 'tidal', 'soundcloud', 'audius', 'mixcloud'] as StreamingService[]).filter((x) => !isStreamingOn(x));
}

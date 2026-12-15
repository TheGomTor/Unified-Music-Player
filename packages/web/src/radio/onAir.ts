import { useSyncExternalStore } from 'react';
import { isRadioTrack, parseOnAir, pushOnAir, type OnAir } from '@ump/core';
import type { PlayerController } from '../player/controller';
import type { RadioNative } from '../backend/native';
import { logWarn } from '../log/errorLog';

/** Songs heard on each station (track id → newest first, max 20), kept on the phone and in backups. */
export const RADIO_PLAYED_KEY = 'ump.radioPlayed.v1';

type Played = Record<string, OnAir[]>;
const listeners = new Set<() => void>();
let played: Played = read();

function read(): Played {
  try {
    const v = JSON.parse(localStorage.getItem(RADIO_PLAYED_KEY) ?? '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Played : {};
  } catch { return {}; }
}
function save() {
  try { localStorage.setItem(RADIO_PLAYED_KEY, JSON.stringify(played)); } catch { /* storage full */ }
  for (const l of listeners) l();
}

export function stationPlayed(trackId: string): OnAir[] { return played[trackId] ?? []; }
export function clearStationPlayed(trackId: string) { const { [trackId]: _gone, ...rest } = played; played = rest; save(); }
export function usePlayedOn(trackId: string): OnAir[] {
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => stationPlayed(trackId));
}

/** Records what a station says is on air: shown by the player (title, lock screen, widget, car) and kept per station. */
export function noteOnAir(controller: PlayerController, stationSourceId: string, text: string, now = Date.now()) {
  const cur = controller.getSnapshot().current;
  if (!cur || !isRadioTrack(cur) || cur.sourceId !== stationSourceId) return;
  const onAir = parseOnAir(text, cur.title, now);
  controller.setOnAir(cur.id, onAir);
  if (onAir) { played = { ...played, [cur.id]: pushOnAir(played[cur.id] ?? [], onAir) }; save(); }
}

/**
 * Asks the phone to look for the song on air while a station plays (every 20 s, a few KB each), and stops when it
 * doesn't. Stations themselves play straight from their address, as before.
 */
export function connectOnAir(controller: PlayerController, native: RadioNative | null): () => void {
  if (!native) return () => {};
  let watching: string | null = null;
  const sync = () => {
    const s = controller.getSnapshot();
    const cur = s.current;
    const live = cur && isRadioTrack(cur) && cur.url && (s.engine.status === 'playing' || s.engine.status === 'loading') ? cur : null;
    const want = live ? `${live.sourceId}\n${live.url}` : null;
    if (want === watching) return;
    watching = want;
    if (live) void native.watch({ id: live.sourceId, url: live.url! }).catch(() => {});
    else void native.unwatch().catch(() => {});
  };
  const unsub = controller.subscribe(sync);
  sync();
  const subs: Promise<{ remove(): Promise<void> }>[] = [
    native.addListener('title', (e) => noteOnAir(controller, e.id, e.title)),
    native.addListener('noTitles', (e) => logWarn('radio', `Station ${e.id} doesn't say what's on air`)),
    native.addListener('failed', (e) => logWarn('radio', `Station ${e.id}: couldn't read what's on air (${e.reason})`)),
  ];
  return () => { unsub(); for (const s of subs) void s.then((h) => h.remove()); };
}

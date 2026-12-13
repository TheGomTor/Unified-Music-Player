import { useSyncExternalStore } from 'react';
import { DEFAULT_SOUND, normalizeSound, type SoundSettings } from '@ump/core';

/** Sound settings (EQ, crossfade, levelling, …), kept on this device. */
export const SOUND_KEY = 'ump.sound.v1';

function load(): SoundSettings {
  try {
    const raw = localStorage.getItem(SOUND_KEY);
    return raw ? normalizeSound(JSON.parse(raw)) : DEFAULT_SOUND;
  } catch { return DEFAULT_SOUND; }
}

let current: SoundSettings | null = null;
const subs = new Set<() => void>();

export function getSound(): SoundSettings { return (current ??= load()); }

export function setSound(next: SoundSettings | ((s: SoundSettings) => SoundSettings)) {
  current = normalizeSound(typeof next === 'function' ? next(getSound()) : next);
  try { localStorage.setItem(SOUND_KEY, JSON.stringify(current)); } catch { /* storage full or blocked: keep it for this session */ }
  for (const cb of subs) cb();
}

export function subscribeSound(cb: () => void) { subs.add(cb); return () => { subs.delete(cb); }; }
export function useSound(): SoundSettings { return useSyncExternalStore(subscribeSound, getSound); }

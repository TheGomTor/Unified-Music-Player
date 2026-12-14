import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { isYouTubeTrack } from '@ump/core';
import type { PlayerController } from './controller';
import { nativePlayback } from '../backend/native';
import { YT_BACKGROUND } from '../backend/features';
import { usePip } from '../ui/pip';

/**
 * While a YouTube song plays, keep the phone from locking itself: YouTube's player only plays while
 * it's visible, so a screen that locks would pause it. After DIM_AFTER_MS without a touch the screen
 * dims to save battery; the next touch brightens it again (and does nothing else).
 */
export const KEEP_SCREEN_KEY = 'ump.ytKeepScreenOn.v1';
export const DIM_AFTER_MS = 30_000;
const CHANGE = 'ump-keep-screen';

export function keepScreenOnEnabled(): boolean { return localStorage.getItem(KEEP_SCREEN_KEY) !== '0'; }
export function setKeepScreenOnEnabled(on: boolean): void {
  localStorage.setItem(KEEP_SCREEN_KEY, on ? '1' : '0');
  window.dispatchEvent(new Event(CHANGE));
}
function subscribeSetting(cb: () => void) { window.addEventListener(CHANGE, cb); return () => window.removeEventListener(CHANGE, cb); }
export function useKeepScreenOnSetting(): boolean { return useSyncExternalStore(subscribeSetting, keepScreenOnEnabled); }

/** Show the player over the lock screen while a YouTube song is current (Android). */
export const LOCK_SCREEN_KEY = 'ump.ytLockScreen.v1';
export function lockScreenEnabled(): boolean { return localStorage.getItem(LOCK_SCREEN_KEY) !== '0'; }
export function setLockScreenEnabled(on: boolean): void {
  localStorage.setItem(LOCK_SCREEN_KEY, on ? '1' : '0');
  window.dispatchEvent(new Event(CHANGE));
}
export function useLockScreenSetting(): boolean { return useSyncExternalStore(subscribeSetting, lockScreenEnabled); }

/**
 * While a YouTube song is current, the app shows on top of the lock screen: if the phone locks with the screen
 * on, the video keeps playing there, and after the power button it's right there on wake (the song continues).
 */
export function ShowOverLockScreen({ controller: c }: { controller: PlayerController }) {
  const s = useSyncExternalStore(c.subscribe, c.getSnapshot);
  const on = !YT_BACKGROUND && useLockScreenSetting() && s.current !== null && isYouTubeTrack(s.current);
  useEffect(() => {
    if (!nativePlayback || !on) return;
    nativePlayback.setShowWhenLocked({ on: true }).catch(() => {});
    return () => { nativePlayback!.setShowWhenLocked({ on: false }).catch(() => {}); };
  }, [on]);
  return null;
}

type WakeLockSentinelLike = { release(): Promise<void> };

/** Hold the screen on (native flag, or the Screen Wake Lock API in a browser). */
async function holdScreen(): Promise<() => void> {
  if (nativePlayback) {
    await nativePlayback.setKeepScreenOn({ on: true }).catch(() => {});
    return () => { nativePlayback!.setKeepScreenOn({ on: false }).catch(() => {}); };
  }
  const wl = (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<WakeLockSentinelLike> } }).wakeLock;
  const sentinel = wl ? await wl.request('screen').catch(() => null) : null;
  return () => { sentinel?.release().catch(() => {}); };
}

export function KeepScreenOn({ controller: c }: { controller: PlayerController }) {
  const s = useSyncExternalStore(c.subscribe, c.getSnapshot);
  const enabled = useKeepScreenOnSetting();
  const active = !YT_BACKGROUND && enabled && s.engine.status === 'playing' && s.current !== null && isYouTubeTrack(s.current);
  const pip = usePip(); // no dimming in the floating window: it would dim the whole screen
  const [dimmed, setDimmed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    if (!active) return;
    let release: (() => void) | null = null;
    let done = false;
    void holdScreen().then((r) => { if (done) r(); else release = r; });
    return () => { done = true; release?.(); };
  }, [active]);

  useEffect(() => {
    if (!active || pip) { setDimmed(false); return; }
    const restart = () => { clearTimeout(timer.current); timer.current = setTimeout(() => setDimmed(true), DIM_AFTER_MS); };
    restart();
    const events = ['pointerdown', 'keydown', 'wheel'] as const;
    events.forEach((e) => window.addEventListener(e, restart, true));
    return () => { clearTimeout(timer.current); events.forEach((e) => window.removeEventListener(e, restart, true)); };
  }, [active, pip]);

  useEffect(() => {
    if (!nativePlayback) return;
    nativePlayback.setDimmed({ on: dimmed }).catch(() => {});
  }, [dimmed]);

  if (!dimmed) return null;
  // Catches the touch that wakes the screen, so it doesn't also press whatever is underneath.
  return (
    <div
      className={nativePlayback ? 'dim-shield' : 'dim-shield dark'}
      aria-label="Tap to brighten"
      onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); setDimmed(false); }}
    />
  );
}

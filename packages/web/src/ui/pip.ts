import { useSyncExternalStore } from 'react';

/**
 * Whether the Android app is shown as a picture-in-picture window (MainActivity sends umppipenter /
 * umppipexit). While it is, <html> gets the "pip" class and Now Playing shows only the video (or
 * cover) and the title.
 */
let inPip = false;
const subs = new Set<() => void>();
function set(v: boolean) {
  if (v === inPip) return;
  inPip = v;
  document.documentElement.classList.toggle('pip', v);
  subs.forEach((cb) => cb());
}
if (typeof document !== 'undefined') {
  document.addEventListener('umppipenter', () => set(true));
  document.addEventListener('umppipexit', () => set(false));
}
export function isPip(): boolean { return inPip; }
function subscribe(cb: () => void) { subs.add(cb); return () => { subs.delete(cb); }; }
export function usePip(): boolean { return useSyncExternalStore(subscribe, isPip); }

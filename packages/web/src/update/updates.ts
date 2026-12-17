import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { pickUpdate, updateCheckDue, UPDATE_RELEASES_URL, type UpdateOffer } from '@ump/core';
import { nativeDiagnostics, nativeUpdates } from '../backend/native';
import { YT_BACKGROUND } from '../backend/features';
import { logInfo, logWarn } from '../log/errorLog';

const AUTO_KEY = 'ump.autoUpdate.v1';
const CHECKED_KEY = 'ump.updateCheckedAt.v1';
/** The build the user said Cancel to in the update popup: only a newer one opens the popup again. */
const SKIPPED_KEY = 'ump.updateSkipped.v1';

export function skippedBuild(): number {
  try { return Number(localStorage.getItem(SKIPPED_KEY)) || 0; } catch { return 0; }
}
export function skipVersion(build: number): void {
  try { localStorage.setItem(SKIPPED_KEY, String(build)); } catch { /* ignore */ }
  logInfo('update', `Build ${build} skipped from the update popup`);
}


export type UpdateState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'current'; at: number }
  | { kind: 'available'; offer: UpdateOffer }
  | { kind: 'downloading'; offer: UpdateOffer; pct: number | null }
  | { kind: 'installing'; offer: UpdateOffer }
  | { kind: 'needsPermission'; offer: UpdateOffer }
  | { kind: 'error'; message: string; offer?: UpdateOffer };

let state: UpdateState = { kind: 'idle' };
const listeners = new Set<() => void>();
function set(s: UpdateState) { state = s; for (const l of listeners) l(); }
export function useUpdateState(): UpdateState {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state, () => state);
}

/** Only the Android app updates itself. */
export const updatesSupported = !!nativeUpdates;

export function autoUpdateOn(): boolean {
  try { return localStorage.getItem(AUTO_KEY) !== 'false'; } catch { return true; }
}
export function setAutoUpdate(on: boolean): void {
  try { localStorage.setItem(AUTO_KEY, on ? 'true' : 'false'); } catch { /* ignore */ }
  for (const l of listeners) l();
}

async function currentBuild(): Promise<number> {
  const info = await nativeDiagnostics?.info();
  const m = info ? /\(build\s+(\d+)\)/.exec(info.app) : null;
  return m ? Number(m[1]) : 0;
}

/** Asks the releases repo for a newer build of this edition. */
export async function checkForUpdate(fetchFn: typeof fetch = fetch): Promise<UpdateOffer | null> {
  set({ kind: 'checking' });
  try {
    const build = await currentBuild();
    const res = await fetchFn(UPDATE_RELEASES_URL, { headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) throw new Error(`GitHub answered HTTP ${res.status}`);
    const offer = pickUpdate(await res.json(), { edition: YT_BACKGROUND ? 2 : 1, currentBuild: build });
    const now = Date.now();
    try { localStorage.setItem(CHECKED_KEY, String(now)); } catch { /* ignore */ }
    set(offer ? { kind: 'available', offer } : { kind: 'current', at: now });
    if (offer) logInfo('update', `Version ${offer.version} (build ${offer.build}) is available; this is build ${build}`);
    return offer;
  } catch (e) {
    const message = (e as Error).message || String(e);
    logWarn('update', `Couldn't check for updates: ${message}`);
    set({ kind: 'error', message: `Couldn't check for updates: ${message}` });
    return null;
  }
}

/** Downloads the offer and opens Android's installer (asks for "Install unknown apps" first if needed). */
export async function installUpdate(offer: UpdateOffer): Promise<void> {
  const n = nativeUpdates;
  if (!n) return;
  try {
    if (!(await n.canInstall()).allowed) {
      set({ kind: 'needsPermission', offer });
      await n.openInstallSettings();
      return;
    }
    set({ kind: 'downloading', offer, pct: null });
    const h = await n.addListener('progress', (p) => {
      if (state.kind === 'downloading') set({ kind: 'downloading', offer, pct: p.total > 0 ? Math.round((p.received / p.total) * 100) : null });
    });
    try { await n.install({ url: offer.url, build: offer.build }); } finally { void h.remove(); }
    set({ kind: 'installing', offer });
    logInfo('update', `Downloaded ${offer.version}; Android's installer opened`);
  } catch (e) {
    const message = (e as Error).message || String(e);
    logWarn('update', `Update to ${offer.version} failed: ${message}`);
    set({ kind: 'error', message: `Couldn't update: ${message}`, offer });
  }
}

/** Shell: once a day (if switched on), 20 s after start-up, look for an update and open the popup (`UpdatePrompt`) for it,
 * unless it's the version the user skipped (or older). Returns the offer to show and a way to close the popup. */
export function useAutoUpdateCheck(): [UpdateOffer | null, () => void] {
  const [prompt, setPrompt] = useState<UpdateOffer | null>(null);
  useEffect(() => {
    if (!updatesSupported || !autoUpdateOn()) return;
    let last: number | null = null;
    try { const v = localStorage.getItem(CHECKED_KEY); last = v === null ? null : Number(v); } catch { /* ignore */ }
    if (!updateCheckDue(last, Date.now())) return;
    const t = setTimeout(() => {
      void checkForUpdate().then((offer) => {
        if (offer && offer.build > skippedBuild()) setPrompt(offer);
      });
    }, 20_000);
    return () => clearTimeout(t);
  }, []);
  return [prompt, useCallback(() => setPrompt(null), [])];
}

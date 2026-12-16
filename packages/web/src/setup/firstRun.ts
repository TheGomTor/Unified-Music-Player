/**
 * Whether the first-run setup assistant should show. Worked out once, when the app starts and before anything else
 * writes app data: a phone that already has Tunebridge data is an existing user and never sees it uninvited.
 */
export const SETUP_KEY = 'ump.setupDone.v1';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'length' | 'key'>;

export function detectFirstRun(store: Store | null): boolean {
  if (!store) return false;
  try {
    if (store.getItem(SETUP_KEY)) return false;
    let existing = false;
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i);
      if (k && k.startsWith('ump.') && k !== SETUP_KEY) { existing = true; break; }
    }
    if (existing) { store.setItem(SETUP_KEY, 'existing'); return false; }
    return true;
  } catch { return false; }
}

const local = typeof localStorage !== 'undefined' ? localStorage : null;
let pending = detectFirstRun(local);
const listeners = new Set<() => void>();

/** True until the assistant is finished or skipped on a first start. */
export function setupPending(): boolean { return pending; }

/** The assistant was finished or skipped. */
export function finishSetup(how: 'done' | 'skipped') {
  try { local?.setItem(SETUP_KEY, how); } catch { /* storage full */ }
  pending = false;
  for (const l of listeners) l();
}

/** Open the assistant again (Settings › Run the setup assistant). */
export function reopenSetup() { pending = true; for (const l of listeners) l(); }

export function subscribeSetup(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }

/** For tests. */
export function _setPending(v: boolean) { pending = v; }

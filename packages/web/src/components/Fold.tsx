import { useEffect, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { Icon } from '../ui/icons';

/**
 * Settings cards that fold open and closed. Until the user taps one, a card follows its `defaultOpen`
 * (closed when its service is off or not set up); after that the choice is kept (localStorage).
 */
const KEY = 'ump.settingsOpen.v1';

function readSaved(): Record<string, boolean> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, boolean> : {};
  } catch { return {}; }
}

let saved: Record<string, boolean> | null = null;
const defaults = new Map<string, boolean>();
const listeners = new Set<() => void>();
let version = 0;

function savedMap(): Record<string, boolean> { return (saved ??= readSaved()); }
function emit() { version++; for (const l of listeners) l(); }
function persist() { try { localStorage.setItem(KEY, JSON.stringify(savedMap())); } catch { /* storage full or off */ } }
function subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }
function getVersion() { return version; }

export function isFoldOpen(id: string, defaultOpen = defaults.get(id) ?? true): boolean {
  return savedMap()[id] ?? defaultOpen;
}

export function setFoldOpen(id: string, open: boolean) {
  saved = { ...savedMap(), [id]: open };
  persist();
  emit();
}

/** Open or close every card on the page. */
export function setAllFolds(open: boolean) {
  const next = { ...savedMap() };
  for (const id of defaults.keys()) next[id] = open;
  saved = next;
  persist();
  emit();
}

/** True when every card on the page is open (for the Open all / Close all button). */
export function useAllFoldsOpen(): boolean {
  useSyncExternalStore(subscribe, getVersion);
  return [...defaults.keys()].every((id) => isFoldOpen(id));
}

/** For tests. */
export function resetFolds() { saved = null; defaults.clear(); emit(); }

/**
 * A group of cards that folds as a whole (Settings › Advanced), closed until opened. It remembers its state
 * like a card and counts for Open all / Close all. Cards inside stay mounted while it's closed.
 */
export function FoldGroup({ id, title, note, defaultOpen = false, children }: { id: string; title: string; note?: ReactNode; defaultOpen?: boolean; children: ReactNode }) {
  useSyncExternalStore(subscribe, getVersion);
  useEffect(() => {
    if (defaults.get(id) !== defaultOpen) { defaults.set(id, defaultOpen); emit(); }
  }, [id, defaultOpen]);
  useEffect(() => () => { if (defaults.delete(id)) emit(); }, [id]);
  const open = isFoldOpen(id, defaultOpen);
  return (
    <section className={`fold-group${open ? ' open' : ''}`} id={id} data-fold-group={id}>
      <button type="button" className="fold-group-head" aria-expanded={open} onClick={() => setFoldOpen(id, !open)}>
        <span className="fold-title">
          <h3 className="settings-group">{title}</h3>
          {note && !open ? <span className="fold-status">{note}</span> : null}
        </span>
        <Icon name="chevronDown" size={20} className="fold-chev" />
      </button>
      <div className="fold-group-body" hidden={!open}>{children}</div>
    </section>
  );
}

interface FoldProps {
  id: string;
  title: ReactNode;
  /** Short one-line state shown next to the title, e.g. "Signed in as …", "Off", "Not set up". */
  status?: ReactNode;
  defaultOpen?: boolean;
  /** Shown at the right of the header, outside the toggle (e.g. a service's on/off switch). */
  extra?: ReactNode;
  as?: 'div' | 'form';
  onSubmit?: (e: FormEvent) => void;
  children: ReactNode;
}

export function Fold({ id, title, status, defaultOpen = true, extra, as = 'div', onSubmit, children }: FoldProps) {
  useSyncExternalStore(subscribe, getVersion);
  useEffect(() => {
    if (defaults.get(id) !== defaultOpen) { defaults.set(id, defaultOpen); emit(); }
  }, [id, defaultOpen]);
  useEffect(() => () => { if (defaults.delete(id)) emit(); }, [id]);
  const open = isFoldOpen(id, defaultOpen);
  const Tag = as;
  return (
    <Tag className={`card fold${open ? ' open' : ''}`} id={id} onSubmit={onSubmit}>
      <div className="fold-head">
        <button type="button" className="fold-toggle" aria-expanded={open} onClick={() => setFoldOpen(id, !open)}>
          <span className="fold-title">
            <h2>{title}</h2>
            {status ? <span className="fold-status">{status}</span> : null}
          </span>
        </button>
        {extra}
        {/* The arrow is always last, so it lines up down the page whether or not a card has a switch. */}
        <button type="button" className="fold-chev-btn" aria-hidden="true" tabIndex={-1} onClick={() => setFoldOpen(id, !open)}>
          <Icon name="chevronDown" size={20} className="fold-chev" />
        </button>
      </div>
      {/* Hidden, not unmounted: forms, tests in progress and polling keep their state while closed. */}
      <div className="fold-body" hidden={!open}>{children}</div>
    </Tag>
  );
}

import { useEffect, useState, type ReactNode } from 'react';
import { Icon, type IconName } from '../ui/icons';
import { useBackLayer } from '../ui/layers';

/**
 * Selection mode for a list: null = off. Android back leaves it. Keys that disappear from
 * `available` (e.g. after an unlike) drop out of the selection.
 */
export function useSelection(available: string[]) {
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const stop = useBackLayer(selected !== null, () => setSelected(null));
  const sig = available.join('\n');
  useEffect(() => {
    setSelected((sel) => {
      if (!sel) return sel;
      const ok = new Set(available);
      const kept = [...sel].filter((k) => ok.has(k));
      return kept.length === sel.size ? sel : new Set(kept);
    });
  }, [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  return {
    selected,
    start: () => setSelected(new Set()),
    stop: () => { if (selected) stop(); },
    toggle: (key: string) => setSelected((sel) => {
      const next = new Set(sel ?? []);
      if (!next.delete(key)) next.add(key);
      return next;
    }),
    setAll: (on: boolean) => setSelected(on ? new Set(available) : new Set()),
    allSelected: selected !== null && available.length > 0 && selected.size === available.length,
  };
}

/** The bar shown while selecting: ✕, count, Select all/none, and the action (e.g. Unlike (3)). */
export function SelectBar({ sel, noun, action, icon, busy, onAction, extra }: {
  sel: ReturnType<typeof useSelection>; noun: string; action: string; icon: IconName; busy?: boolean; onAction: () => void;
  /** Another action before the main one (gets the count too). */
  extra?: { action: string; icon: IconName; onAction: () => void };
}) {
  const n = sel.selected?.size ?? 0;
  return (
    <div className={`select-bar${extra ? ' two-actions' : ''}`} role="toolbar" aria-label={`Selected ${noun}`}>
      <button className="icon-btn" aria-label="Cancel selecting" onClick={sel.stop}><Icon name="close" /></button>
      <span className="select-count">{n ? `${n} selected` : `Tap ${noun} to select`}</span>
      <button className="pill small" onClick={() => sel.setAll(!sel.allSelected)}>{extra ? (sel.allSelected ? 'None' : 'All') : sel.allSelected ? 'Select none' : 'Select all'}</button>
      {extra && (
        <button className="pill small" disabled={!n || busy} onClick={extra.onAction}>
          <Icon name={extra.icon} size={16} /> {extra.action}{n ? ` (${n})` : ''}
        </button>
      )}
      <button className="pill small accent" disabled={!n || busy} onClick={onAction}>
        <Icon name={icon} size={16} /> {action}{n ? ` (${n})` : ''}
      </button>
    </div>
  );
}

import { useEffect, useRef } from 'react';

/**
 * Overlays (song menu, full-screen player) take part in browser history, so Android's back
 * gesture closes the top overlay instead of leaving the page. A small stack makes sure only the
 * topmost layer reacts to a "back".
 */
type Layer = { close: () => void; after: (() => void) | null };
const stack: Layer[] = [];
/** Set when we go back ourselves to drop an entry of a layer that already closed. */
let skipPops = 0;

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    if (skipPops > 0) { skipPops--; return; }
    const top = stack.pop();
    if (!top) return;
    top.close();
    if (typeof top.after === 'function') { const a = top.after; setTimeout(() => a(), 0); }
  });
}

/** While `open`, the overlay owns one history entry. Returns `dismiss(then?)` for closing from UI. */
export function useBackLayer(open: boolean, onClose: () => void) {
  const layer = useRef<Layer | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const l: Layer = { close: () => closeRef.current(), after: null };
    layer.current = l;
    stack.push(l);
    history.pushState({ umpLayer: stack.length }, '');
    return () => {
      // Closed without going back (e.g. unmounted): drop it from the stack and its history entry.
      const i = stack.indexOf(l);
      if (i >= 0) { stack.splice(i, 1); if (i === stack.length && history.state?.umpLayer) { skipPops++; history.back(); } }
      layer.current = null;
    };
  }, [open]);

  return (then?: () => void) => {
    // Only a function: used straight as a click handler, this gets the click event, which must never run.
    const next = typeof then === 'function' ? then : null;
    const l = layer.current;
    if (l && stack[stack.length - 1] === l) { l.after = next; history.back(); }
    else { closeRef.current(); next?.(); }
  };
}

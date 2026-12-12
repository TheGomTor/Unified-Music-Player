import { useRef, type PointerEvent as RPointerEvent } from 'react';

/**
 * Touch gestures for list rows: long-press (also right-click) opens the song menu, a horizontal
 * swipe triggers an action. Rows use `touch-action: pan-y`, so vertical scrolling stays native.
 */
export interface RowGestureOptions {
  onLongPress?: () => void;
  onSwipeRight?: () => void;
  onSwipeLeft?: () => void;
  /** Called with the current horizontal offset while swiping (for the reveal animation). */
  onSwipeMove?: (dx: number) => void;
}

export const SWIPE_THRESHOLD = 72;
/** Shared across rows: the click that ends a long-press or swipe must not also play the song. */
const suppress = { current: false };
const LONG_PRESS_MS = 450;
const MOVE_TOLERANCE = 10;

export function useRowGestures(o: RowGestureOptions) {
  const st = useRef<{ x: number; y: number; id: number; timer: ReturnType<typeof setTimeout> | null; swiping: boolean; fired: boolean } | null>(null);
  const opts = useRef(o);
  opts.current = o;

  const end = (commit: boolean, dx = 0) => {
    const s = st.current;
    if (!s) return;
    if (s.timer) clearTimeout(s.timer);
    if (commit && s.swiping) {
      if (dx >= SWIPE_THRESHOLD) opts.current.onSwipeRight?.();
      else if (dx <= -SWIPE_THRESHOLD) opts.current.onSwipeLeft?.();
    }
    opts.current.onSwipeMove?.(0);
    st.current = null;
  };

  return {
    /** True right after a long-press/swipe so the click that follows can be ignored. */
    consumedClick: () => { const f = suppress.current; suppress.current = false; return f; },
    handlers: {
      onPointerDown: (e: RPointerEvent) => {
        if (e.button !== 0) return;
        const s = { x: e.clientX, y: e.clientY, id: e.pointerId, timer: null as ReturnType<typeof setTimeout> | null, swiping: false, fired: false };
        if (opts.current.onLongPress && e.pointerType !== 'mouse') {
          s.timer = setTimeout(() => {
            s.fired = true; suppress.current = true;
            navigator.vibrate?.(12);
            opts.current.onLongPress?.();
          }, LONG_PRESS_MS);
        }
        st.current = s;
      },
      onPointerMove: (e: RPointerEvent) => {
        const s = st.current;
        if (!s || s.id !== e.pointerId || s.fired) return;
        const dx = e.clientX - s.x, dy = e.clientY - s.y;
        if (!s.swiping && (Math.abs(dx) > MOVE_TOLERANCE || Math.abs(dy) > MOVE_TOLERANCE)) {
          if (s.timer) { clearTimeout(s.timer); s.timer = null; }
          const canSwipe = e.pointerType !== 'mouse' && (opts.current.onSwipeLeft || opts.current.onSwipeRight);
          if (canSwipe && Math.abs(dx) > Math.abs(dy) * 1.5) { s.swiping = true; suppress.current = true; }
          else { st.current = null; return; }
        }
        if (s.swiping) {
          const limited = (dx > 0 && !opts.current.onSwipeRight) || (dx < 0 && !opts.current.onSwipeLeft) ? 0 : dx;
          opts.current.onSwipeMove?.(Math.max(-140, Math.min(140, limited)));
        }
      },
      onPointerUp: (e: RPointerEvent) => { const s = st.current; end(true, s ? e.clientX - s.x : 0); },
      onPointerCancel: () => end(false),
      onPointerLeave: (e: RPointerEvent) => { if (e.pointerType === 'mouse') end(false); },
      onContextMenu: (e: React.MouseEvent) => {
        if (!opts.current.onLongPress) return;
        e.preventDefault();
        if (st.current?.fired) return; // touch long-press already opened it
        end(false);
        opts.current.onLongPress();
      },
    },
  };
}

/**
 * Vertical drag-to-dismiss for sheets and the full-screen player: follows the finger and
 * closes past a threshold. Returns handlers for the drag area and the current offset.
 */
export function useDragDismiss(onDismiss: () => void, setOffset: (dy: number) => void, threshold = 110) {
  const st = useRef<{ y: number; x: number; id: number; active: boolean } | null>(null);
  return {
    onPointerDown: (e: RPointerEvent) => { if (e.button === 0) st.current = { y: e.clientY, x: e.clientX, id: e.pointerId, active: false }; },
    onPointerMove: (e: RPointerEvent) => {
      const s = st.current;
      if (!s || s.id !== e.pointerId) return;
      const dy = e.clientY - s.y, dx = e.clientX - s.x;
      if (!s.active) {
        if (dy > 8 && dy > Math.abs(dx)) { s.active = true; (e.currentTarget as Element).setPointerCapture?.(e.pointerId); }
        else if (Math.abs(dx) > 8 || dy < -8) { st.current = null; return; }
      }
      if (s.active) setOffset(Math.max(0, dy));
    },
    onPointerUp: (e: RPointerEvent) => {
      const s = st.current;
      st.current = null;
      if (!s?.active) return;
      const dy = e.clientY - s.y;
      if (dy > threshold) onDismiss(); else setOffset(0);
    },
    onPointerCancel: () => { st.current = null; setOffset(0); },
  };
}

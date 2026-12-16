import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** Lists longer than this draw only the rows near the screen; shorter ones draw every row as before. */
export const WINDOW_FROM = 80;
const OVERSCAN = 12;

/**
 * Which rows to draw: those within the visible part of the scroller (plus some above and below), given where the
 * list starts inside it. Pure so it can be tested.
 */
export function visibleRange(o: { count: number; rowHeight: number; listTop: number; scrollTop: number; viewHeight: number; overscan?: number }): { start: number; end: number } {
  const over = o.overscan ?? OVERSCAN;
  const h = Math.max(1, o.rowHeight);
  const first = Math.floor((o.scrollTop - o.listTop) / h);
  const last = Math.ceil((o.scrollTop + o.viewHeight - o.listTop) / h);
  const start = Math.max(0, Math.min(o.count, first - over));
  const end = Math.max(start, Math.min(o.count, last + over));
  return { start, end };
}

/** The nearest ancestor that scrolls vertically, or null for the page itself. */
function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let p = el?.parentElement ?? null; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if (oy === 'auto' || oy === 'scroll') return p;
  }
  return null;
}

/**
 * Windowing for a long list of same-height rows inside whatever scrolls around it. Returns the rows to draw and the
 * blank space above and below them; with `count` under WINDOW_FROM everything is drawn.
 */
export function useWindowedRows(listRef: RefObject<HTMLElement | null>, count: number, guessHeight: number) {
  const on = count >= WINDOW_FROM;
  const [rowHeight, setRowHeight] = useState(guessHeight);
  const [range, setRange] = useState(() => ({ start: 0, end: on ? Math.min(count, 30) : count }));
  const heightRef = useRef(rowHeight);
  heightRef.current = rowHeight;

  useLayoutEffect(() => {
    if (!on) { setRange({ start: 0, end: count }); return; }
    const list = listRef.current;
    if (!list) return;
    const scroller = scrollParent(list);
    let frame = 0;
    const update = () => {
      frame = 0;
      // Measure a drawn row: themes and font sizes change the height.
      const row = list.querySelector<HTMLElement>('[data-vrow]');
      const h = row ? row.getBoundingClientRect().height : 0;
      if (h > 0 && Math.abs(h - heightRef.current) > 0.5) { heightRef.current = h; setRowHeight(h); }
      const listRect = list.getBoundingClientRect();
      const viewTop = scroller ? scroller.getBoundingClientRect().top : 0;
      const viewHeight = scroller ? scroller.clientHeight : window.innerHeight;
      const next = visibleRange({ count, rowHeight: heightRef.current, listTop: listRect.top - viewTop, scrollTop: 0, viewHeight });
      setRange((r) => (r.start === next.start && r.end === next.end ? r : next));
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    const target: HTMLElement | Window = scroller ?? window;
    target.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
    ro?.observe(list);
    return () => {
      target.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      ro?.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [listRef, count, on]);

  const start = on ? Math.min(range.start, count) : 0;
  const end = on ? Math.min(Math.max(range.end, start), count) : count;
  return { on, start, end, padTop: on ? start * rowHeight : 0, padBottom: on ? (count - end) * rowHeight : 0 };
}

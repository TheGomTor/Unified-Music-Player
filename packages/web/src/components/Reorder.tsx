import { useRef, useState, type ReactNode, type PointerEvent as RPointerEvent } from 'react';
import { Icon } from '../ui/icons';

/**
 * Drag-to-reorder list for touch and mouse: drag a row by its grip; the other rows slide
 * out of the way, and the move is committed on release.
 */
export function ReorderList<T>({ items, keyOf, render, onMove, onRemove, removeLabel = 'Remove' }: {
  items: T[];
  keyOf: (item: T) => string;
  render: (item: T, index: number) => ReactNode;
  onMove: (from: number, to: number) => void;
  onRemove?: (index: number) => void;
  removeLabel?: string;
}) {
  const [drag, setDrag] = useState<{ from: number; dy: number; h: number } | null>(null);
  const start = useRef<{ y: number; id: number } | null>(null);
  const target = drag ? Math.max(0, Math.min(items.length - 1, drag.from + Math.round(drag.dy / drag.h))) : -1;

  const down = (i: number) => (e: RPointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const row = e.currentTarget.closest('.reorder-row') as HTMLElement | null;
    start.current = { y: e.clientY, id: e.pointerId };
    setDrag({ from: i, dy: 0, h: row?.offsetHeight || 60 });
  };
  const move = (e: RPointerEvent) => {
    if (!start.current || start.current.id !== e.pointerId) return;
    const dy = e.clientY - start.current.y;
    setDrag((d) => (d ? { ...d, dy } : d));
  };
  const up = () => {
    if (drag && target !== drag.from) onMove(drag.from, target);
    start.current = null;
    setDrag(null);
  };
  const keyMove = (i: number, by: number) => (e: React.KeyboardEvent) => {
    const j = i + by;
    if (j >= 0 && j < items.length) { e.preventDefault(); onMove(i, j); }
  };

  return (
    <div className="reorder" role="list">
      {items.map((it, i) => {
        let offset = 0;
        if (drag && i !== drag.from) {
          if (drag.from < target && i > drag.from && i <= target) offset = -drag.h;
          if (drag.from > target && i < drag.from && i >= target) offset = drag.h;
        }
        const dragging = drag?.from === i;
        return (
          <div key={keyOf(it)} role="listitem" className={`reorder-row${dragging ? ' dragging' : ''}`}
            style={{ transform: dragging ? `translateY(${drag!.dy}px)` : offset ? `translateY(${offset}px)` : undefined }}>
            <button className="grip" aria-label="Drag to reorder (or use arrow keys)" onPointerDown={down(i)} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
              onKeyDown={(e) => { if (e.key === 'ArrowUp') keyMove(i, -1)(e); if (e.key === 'ArrowDown') keyMove(i, 1)(e); }}>
              <Icon name="grip" />
            </button>
            <div className="reorder-content">{render(it, i)}</div>
            {onRemove && <button className="icon-btn" aria-label={removeLabel} title={removeLabel} onClick={() => onRemove(i)}><Icon name="close" size={20} /></button>}
          </div>
        );
      })}
    </div>
  );
}

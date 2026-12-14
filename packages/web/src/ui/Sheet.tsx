import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useDragDismiss } from './gestures';

/**
 * Bottom sheet (phone) / centered panel (desktop). Closes on backdrop tap, Escape or a swipe down;
 * the caller wires Android back via useBackLayer and passes `onDismiss`.
 */
export function Sheet({ open, onDismiss, children, label }: { open: boolean; onDismiss: () => void; children: ReactNode; label: string }) {
  const [dy, setDy] = useState(0);
  const drag = useDragDismiss(onDismiss, setDy, 90);
  useEffect(() => { if (open) setDy(0); }, [open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onDismiss(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onDismiss]);
  if (!open) return null;
  return createPortal(
    <div className="sheet-root" role="presentation">
      <div className="sheet-backdrop" onClick={() => onDismiss()} style={{ opacity: Math.max(0, 1 - dy / 300) }} />
      <div className="sheet" role="dialog" aria-modal="true" aria-label={label} style={{ transform: dy ? `translateY(${dy}px)` : undefined, transition: dy ? 'none' : undefined }}>
        <div className="sheet-grab" {...drag}><span /></div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

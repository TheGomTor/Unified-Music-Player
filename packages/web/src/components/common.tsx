import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Track } from '@ump/core';
import { backend } from '../backend';

export const PROVIDER_LABEL: Record<string, string> = { local: 'Local', mock: 'Demo stream', subsonic: 'Subsonic' };

export function SourceBadge({ track, compact = false }: { track: Pick<Track, 'kind' | 'providerId'>; compact?: boolean }) {
  const label = PROVIDER_LABEL[track.providerId] ?? track.providerId;
  return (
    <span className={`badge badge-${track.kind}`} title={`${track.kind === 'local' ? 'Local file' : 'Streaming'} · ${label}`}>
      <span aria-hidden>{track.kind === 'local' ? '💾' : '☁'}</span>
      {!compact && <span>{label}</span>}
    </span>
  );
}

export function Artwork({ track, size = 40, className = '' }: { track: Track | null; size?: number; className?: string }) {
  const [failed, setFailed] = useState(false);
  const url = track && !failed ? backend.artworkUrl(track, size > 100 ? 512 : 160) : null;
  useEffect(() => setFailed(false), [track?.id]);
  return (
    <div className={`art ${className}`} style={{ width: size, height: size }}>
      {url ? <img src={url} alt="" loading="lazy" onError={() => setFailed(true)} /> : <span aria-hidden>♪</span>}
    </div>
  );
}

/** Small accessible popover menu. */
export function Menu({ label, children, className = '' }: { label: ReactNode; children: (close: () => void) => ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
  }, [open]);
  return (
    <div className={`menu ${className}`} ref={ref}>
      <button className="icon-btn" aria-haspopup="menu" aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }} title="More actions">{label}</button>
      {open && <div className="menu-pop" role="menu" onClick={(e) => e.stopPropagation()}>{children(() => setOpen(false))}</div>}
    </div>
  );
}

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

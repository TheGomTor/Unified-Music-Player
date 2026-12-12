import { useEffect, useRef, useState } from 'react';
import { isYouTubeTrack } from '@ump/core';
import { usePlayer, usePlayerState, useYouTubePlayer } from '../player/PlayerContext';
import { Icon } from '../ui/icons';

const CORNER_KEY = 'ump.ytFloatCorner.v1';
/** YouTube requires its player to be at least 200x200. */
export const FLOAT_SIZE = 200;

/**
 * While a YouTube song plays and Now Playing is closed, the video keeps playing in a small box floating
 * above the mini player (it has to stay visible). Drag its bar to switch corners, tap it to open
 * Now Playing; ✕ pauses the song, which hides the box until it plays again.
 */
export function YouTubeFloat({ npOpen, onOpen }: { npOpen: boolean; onOpen: () => void }) {
  const player = usePlayer();
  const s = usePlayerState();
  const yt = useYouTubePlayer();
  const t = s.current;
  // Tracked while Now Playing is open too, so closing it hands the video straight to the box.
  const wants = t !== null && isYouTubeTrack(t) && (s.engine.status === 'playing' || s.engine.status === 'loading');
  // Stay up through a brief pause between songs, so the video isn't torn down and rebuilt.
  const [shown, setShown] = useState(wants);
  useEffect(() => {
    if (wants) { setShown(true); return; }
    const id = setTimeout(() => setShown(false), 400);
    return () => clearTimeout(id);
  }, [wants]);

  const [corner, setCorner] = useState<'left' | 'right'>(() => (localStorage.getItem(CORNER_KEY) === 'left' ? 'left' : 'right'));
  const [dx, setDx] = useState(0);
  const drag = useRef<{ x: number; moved: boolean } | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!shown || npOpen) return;
    const el = stage.current;
    yt.attach(el);
    return () => yt.release(el);
  }, [yt, shown, npOpen]);

  if (!shown || npOpen || !t || !isYouTubeTrack(t)) return null;
  return (
    <div className={`yt-float ${corner}`} style={{ transform: dx ? `translateX(${dx}px)` : undefined, transition: dx ? 'none' : undefined }}>
      <div className="yt-float-bar"
        onPointerDown={(e) => { if ((e.target as HTMLElement).closest('button')) return; drag.current = { x: e.clientX, moved: false }; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => { const d = drag.current; if (!d) return; const m = e.clientX - d.x; if (Math.abs(m) > 6) d.moved = true; if (d.moved) setDx(m); }}
        onPointerUp={(e) => {
          const d = drag.current; drag.current = null;
          if (!d) return;
          setDx(0);
          if (!d.moved) { onOpen(); return; }
          const next = e.clientX < window.innerWidth / 2 ? 'left' : 'right';
          setCorner(next); localStorage.setItem(CORNER_KEY, next);
        }}
        onPointerCancel={() => { drag.current = null; setDx(0); }}>
        <Icon name="expand" size={14} />
        <span className="yt-float-title ellipsis">{t.title}</span>
        <button className="icon-btn" aria-label="Close video (pauses the song)" title="Close video" onClick={() => player.pause()}><Icon name="close" size={16} /></button>
      </div>
      <div className="yt-float-stage" ref={stage} />
    </div>
  );
}

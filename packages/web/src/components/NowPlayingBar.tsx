import { useEffect, useState } from 'react';
import { formatDuration } from '@ump/core';
import { usePlayer, usePlayerState } from '../player/PlayerContext';
import { Artwork, SourceBadge } from './common';

export function NowPlayingBar({ onOpenQueue }: { onOpenQueue: () => void }) {
  const player = usePlayer();
  const s = usePlayerState();
  const { engine, current, queue } = s;
  const [scrub, setScrub] = useState<number | null>(null);
  const duration = engine.duration ?? current?.durationSec ?? 0;
  const time = scrub ?? engine.currentTime;
  const pct = duration ? (time / duration) * 100 : 0;
  const buf = duration ? Math.min(100, (engine.bufferedEnd / duration) * 100) : 0;
  const playing = engine.status === 'playing' || engine.status === 'loading';

  // Global keyboard shortcuts (ignored while typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el.isContentEditable) return;
      if (e.key === ' ' && !(el instanceof HTMLButtonElement)) { e.preventDefault(); player.toggle(); }
      else if (e.key === 'ArrowRight' && e.shiftKey) player.next();
      else if (e.key === 'ArrowLeft' && e.shiftKey) player.previous();
      else if (e.key === 'ArrowRight') player.seek(player.getSnapshot().engine.currentTime + 5);
      else if (e.key === 'ArrowLeft') player.seek(player.getSnapshot().engine.currentTime - 5);
      else if (e.key.toLowerCase() === 'm') player.setMuted(!player.getSnapshot().engine.muted);
      else if (e.key.toLowerCase() === 's') player.toggleShuffle();
      else if (e.key.toLowerCase() === 'r') player.cycleRepeat();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [player]);

  const repeatIcon = queue.repeat === 'one' ? '🔂' : '🔁';
  return (
    <footer className="nowbar" aria-label="Now playing">
      {s.notice && <div className="nowbar-notice" role="status" onClick={() => player.dismissNotice()}>{s.notice}</div>}
      <div className="np-track">
        <Artwork track={current} size={56} className="np-art" />
        {current ? (
          <div className="np-meta">
            <div className="np-title" title={current.title}>{current.title}</div>
            <div className="np-artist" title={`${current.artist} — ${current.album}`}>{current.artist} <span className="muted">· {current.album}</span></div>
            <SourceBadge track={current} />
          </div>
        ) : <div className="np-meta muted">Nothing playing</div>}
      </div>

      <div className="np-center">
        <div className="np-controls">
          <button className={`icon-btn${queue.shuffle ? ' active' : ''}`} onClick={() => player.toggleShuffle()} aria-pressed={queue.shuffle} title="Shuffle (S)">🔀</button>
          <button className="icon-btn" onClick={() => player.previous()} disabled={!current} title="Previous (Shift+←)">⏮</button>
          <button className="play-btn" onClick={() => player.toggle()} disabled={!current} aria-label={playing ? 'Pause' : 'Play'} title="Play/Pause (Space)">
            {engine.status === 'loading' ? <span className="spinner" /> : playing ? '❚❚' : '▶'}
          </button>
          <button className="icon-btn" onClick={() => player.next()} disabled={!s.canNext} title="Next (Shift+→)">⏭</button>
          <button className={`icon-btn${queue.repeat !== 'off' ? ' active' : ''}`} onClick={() => player.cycleRepeat()} aria-label={`Repeat: ${queue.repeat}`} title={`Repeat: ${queue.repeat} (R)`}>{repeatIcon}</button>
        </div>
        <div className="np-progress">
          <span className="time">{formatDuration(time)}</span>
          <div className="scrub" style={{ ['--pct' as string]: `${pct}%`, ['--buf' as string]: `${buf}%` }}>
            <input
              type="range" min={0} max={duration || 1} step={0.1} value={Math.min(time, duration || 1)} disabled={!current || !duration}
              aria-label="Seek" aria-valuetext={`${formatDuration(time)} of ${formatDuration(duration)}`}
              onChange={(e) => setScrub(Number(e.target.value))}
              onPointerUp={() => { if (scrub != null) { player.seek(scrub); setScrub(null); } }}
              onKeyUp={() => { if (scrub != null) { player.seek(scrub); setScrub(null); } }}
            />
          </div>
          <span className="time">{formatDuration(duration || null)}</span>
        </div>
        {engine.status === 'error' && <div className="np-error">{engine.error}</div>}
      </div>

      <div className="np-right">
        <button className="icon-btn" onClick={onOpenQueue} title="Queue">☰ <span className="count">{queue.order.length}</span></button>
        <button className="icon-btn" onClick={() => player.setMuted(!engine.muted)} aria-label={engine.muted ? 'Unmute' : 'Mute'} title="Mute (M)">
          {engine.muted || engine.volume === 0 ? '🔇' : engine.volume < 0.5 ? '🔉' : '🔊'}
        </button>
        <input className="volume" type="range" min={0} max={1} step={0.01} value={engine.muted ? 0 : engine.volume} aria-label="Volume"
          style={{ ['--pct' as string]: `${(engine.muted ? 0 : engine.volume) * 100}%` }}
          onChange={(e) => { player.setMuted(false); player.setVolume(Number(e.target.value)); }} />
      </div>
    </footer>
  );
}

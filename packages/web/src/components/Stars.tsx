import type { Track } from '@ump/core';
import { Icon } from '../ui/icons';
import { playedText, useTrackStats } from './useStats';

/** 1–5 stars; tapping the current rating clears it. */
export function StarRating({ value, onChange, size = 22 }: { value: number; onChange: (n: number) => void; size?: number }) {
  return (
    <div className="stars" role="radiogroup" aria-label="Rating">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" className={`icon-btn star${n <= value ? ' on' : ''}`} role="radio" aria-checked={n === value}
          aria-label={n === value ? `${n} star${n > 1 ? 's' : ''}, tap to clear` : `${n} star${n > 1 ? 's' : ''}`}
          onClick={(e) => { e.stopPropagation(); onChange(n === value ? 0 : n); }} onPointerDown={(e) => e.stopPropagation()}>
          <Icon name={n <= value ? 'starFill' : 'star'} size={size} />
        </button>
      ))}
    </div>
  );
}

/** Stars plus "Played 12 times" for one song (Now Playing, song menu). */
export function SongStats({ track, size }: { track: Track; size?: number }) {
  const { stats, rate } = useTrackStats(track.id);
  return (
    <div className="song-stats">
      <StarRating value={stats?.rating ?? 0} onChange={(n) => void rate(n)} size={size} />
      <span className="muted small">{playedText(stats)}</span>
    </div>
  );
}

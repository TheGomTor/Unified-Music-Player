import { useState, type ReactNode } from 'react';
import { formatDuration, type Track } from '@ump/core';
import { usePlayer, usePlayerState } from '../player/PlayerContext';
import { useAppData } from '../AppData';
import { useTrackMenu, type MenuAction } from '../ui/TrackMenu';
import { useRowGestures, SWIPE_THRESHOLD } from '../ui/gestures';
import { Icon } from '../ui/icons';
import { Artwork, SourceIcon } from './common';
import { LikeButton } from './Like';

export interface TrackRowItem {
  key: string;
  track: Track | null;
  /** Shown when the song is unavailable (its source is offline). */
  placeholder?: { title: string | null; artist: string | null };
}

export interface TrackListProps {
  items: TrackRowItem[];
  onPlay: (index: number) => void;
  /** Album pages show track numbers instead of covers. */
  variant?: 'default' | 'album';
  /** Highlight by row key (queue) instead of by playing song id. */
  activeKey?: string | null;
  /** Extra menu entries per row (e.g. "Remove from this playlist"). */
  menuExtra?: (item: TrackRowItem, index: number) => MenuAction[];
  empty?: ReactNode;
  /** A tappable heart on every row (otherwise liked songs just show a small heart). */
  showLike?: boolean;
  /** Selection mode: tapping a row ticks it (by key) instead of playing; swipes and the menu are off. */
  selected?: ReadonlySet<string>;
  onToggleSelect?: (key: string) => void;
}

/** Song list: tap plays, ⋯ / long-press / right-click opens the menu, swipe right queues, swipe left plays next. */
export function TrackList({ items, onPlay, variant = 'default', activeKey, menuExtra, empty, showLike, selected, onToggleSelect }: TrackListProps) {
  if (items.length === 0) return <div className="empty">{empty ?? 'Nothing here yet.'}</div>;
  return (
    <div className="track-list" role="list">
      {items.map((it, i) => <TrackRow key={it.key} item={it} index={i} onPlay={onPlay} variant={variant} activeKey={activeKey} menuExtra={menuExtra} showLike={showLike} selected={selected} onToggleSelect={onToggleSelect} />)}
    </div>
  );
}

function TrackRow({ item, index, onPlay, variant, activeKey, menuExtra, showLike, selected, onToggleSelect }: { item: TrackRowItem; index: number } & Pick<TrackListProps, 'onPlay' | 'variant' | 'activeKey' | 'menuExtra' | 'showLike' | 'selected' | 'onToggleSelect'>) {
  const t = item.track;
  const { current, engine } = usePlayerState();
  const player = usePlayer();
  const { toast, isLiked: liked } = useAppData();
  const openMenu = useTrackMenu();
  const [dx, setDx] = useState(0);
  const active = activeKey != null ? activeKey === item.key : t != null && current?.id === t.id;
  const playing = active && (engine.status === 'playing' || engine.status === 'loading');
  const menu = () => t && openMenu({ tracks: [t], extra: menuExtra?.(item, index) });
  const selecting = selected != null;
  const ticked = selecting && selected.has(item.key);
  const g = useRowGestures({
    onLongPress: t && !selecting ? menu : undefined,
    onSwipeRight: t && !selecting ? () => { player.enqueue([t]); toast(`Added "${t.title}" to the queue`); } : undefined,
    onSwipeLeft: t && !selecting ? () => { player.playNext([t]); toast(`"${t.title}" will play next`); } : undefined,
    onSwipeMove: setDx,
  });

  return (
    <div className={`trow-wrap${selecting ? ' selecting' : ''}${dx > 0 ? ' reveal-right' : dx < 0 ? ' reveal-left' : ''}${Math.abs(dx) >= SWIPE_THRESHOLD ? ' armed' : ''}`} role="listitem">
      <div className="trow-reveal left"><Icon name="queue" /> Add to queue</div>
      <div className="trow-reveal right">Play next <Icon name="playNext" /></div>
      <div
        className={`trow${active ? ' active' : ''}${!t ? ' unavailable' : ''}${ticked ? ' ticked' : ''}`}
        style={dx ? { transform: `translateX(${dx}px)`, transition: 'none' } : undefined}
        onClick={() => { if (g.consumedClick()) return; if (selecting) onToggleSelect?.(item.key); else if (t) onPlay(index); }}
        onKeyDown={(e) => { if (e.key !== 'Enter' && e.key !== ' ') return; if (selecting) { e.preventDefault(); onToggleSelect?.(item.key); } else if (e.key === 'Enter' && t) onPlay(index); }}
        tabIndex={0}
        role={selecting ? 'checkbox' : undefined}
        aria-checked={selecting ? ticked : undefined}
        aria-label={t ? `${t.title} by ${t.artist}` : `${item.placeholder?.title ?? 'Unavailable song'} (unavailable)`}
        {...g.handlers}
      >
        {selecting && <span className={`trow-check${ticked ? ' on' : ''}`} aria-hidden="true">{ticked && <Icon name="check" size={16} strokeWidth={3} />}</span>}
        {variant === 'album' ? (
          <span className="trow-num">{playing ? <Eq /> : t?.trackNo ?? index + 1}</span>
        ) : (
          <span className="trow-art"><Artwork track={t} size={48} />{playing && <span className="trow-eq"><Eq /></span>}</span>
        )}
        <span className="trow-text">
          <span className="trow-title">{t?.title ?? item.placeholder?.title ?? 'Unknown song'}</span>
          <span className="trow-sub">
            {t && <SourceIcon track={t} />}
            {t ? (variant === 'album' ? t.artist : `${t.artist} · ${t.album}`) : `${item.placeholder?.artist ?? ''} · unavailable`}
          </span>
        </span>
        {t && showLike ? <LikeButton track={t} size={20} /> : t && liked(t.id) && <Icon name="heartFill" size={15} className="trow-heart" />}
        <span className="trow-dur">{formatDuration(t?.durationSec)}</span>
        {!selecting && <button className="icon-btn trow-more" aria-label="More actions" disabled={!t}
          onClick={(e) => { e.stopPropagation(); menu(); }} onPointerDown={(e) => e.stopPropagation()}>
          <Icon name="more" />
        </button>}
      </div>
    </div>
  );
}

export function Eq() { return <span className="eq" aria-label="Playing"><i /><i /><i /></span>; }

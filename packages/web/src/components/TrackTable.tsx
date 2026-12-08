import { useState, type ReactNode } from 'react';
import { formatDuration, type Track } from '@ump/core';
import { usePlayerState } from '../player/PlayerContext';
import { Artwork, SourceBadge } from './common';
import { TrackActions } from './TrackActions';

export interface Row {
  key: string;
  track: Track | null;
  /** Shown when track is null (source unavailable). */
  placeholder?: { title: string | null; artist: string | null };
}

/**
 * Track list shared by Library, Playlist and Queue views. Double-click/Enter plays;
 * optional drag-and-drop reordering and per-row extra actions.
 */
export function TrackTable(props: {
  rows: Row[];
  onPlay: (index: number) => void;
  onReorder?: (from: number, to: number) => void;
  rowExtra?: (row: Row, index: number) => ReactNode;
  menuExtra?: (row: Row, index: number, close: () => void) => ReactNode;
  highlightKey?: string | null;
  showIndex?: boolean;
  empty?: ReactNode;
}) {
  const { current, engine } = usePlayerState();
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);

  if (props.rows.length === 0) return <div className="empty">{props.empty ?? 'Nothing here yet.'}</div>;

  return (
    <div className="track-table" role="table">
      <div className="tt-head" role="row">
        <span className="c-idx">#</span><span className="c-title">Title</span><span className="c-album">Album</span>
        <span className="c-src">Source</span><span className="c-dur">⏱</span><span className="c-act" />
      </div>
      {props.rows.map((row, i) => {
        const t = row.track;
        const isCurrent = props.highlightKey != null ? props.highlightKey === row.key : t != null && current?.id === t.id;
        const playing = isCurrent && engine.status === 'playing';
        return (
          <div
            key={row.key}
            role="row"
            tabIndex={0}
            className={`tt-row${isCurrent ? ' current' : ''}${!t ? ' unavailable' : ''}${dragOver === i ? ' drag-over' : ''}`}
            onDoubleClick={() => t && props.onPlay(i)}
            onKeyDown={(e) => { if (e.key === 'Enter' && t) props.onPlay(i); }}
            draggable={Boolean(props.onReorder)}
            onDragStart={props.onReorder ? (e) => { setDragFrom(i); e.dataTransfer.effectAllowed = 'move'; } : undefined}
            onDragOver={props.onReorder ? (e) => { e.preventDefault(); setDragOver(i); } : undefined}
            onDragLeave={props.onReorder ? () => setDragOver(null) : undefined}
            onDrop={props.onReorder ? (e) => { e.preventDefault(); if (dragFrom !== null && dragFrom !== i) props.onReorder!(dragFrom, i); setDragFrom(null); setDragOver(null); } : undefined}
            onDragEnd={() => { setDragFrom(null); setDragOver(null); }}
          >
            <span className="c-idx">
              <button className="play-cell" disabled={!t} onClick={() => props.onPlay(i)} aria-label={`Play ${t?.title ?? ''}`}>
                <span className="num">{playing ? <span className="eq" aria-label="playing"><i /><i /><i /></span> : props.showIndex === false ? '' : i + 1}</span>
                <span className="tri">▶</span>
              </button>
            </span>
            <span className="c-title">
              <Artwork track={t} size={36} />
              <span className="title-stack">
                <span className="t-title" title={t?.title ?? row.placeholder?.title ?? ''}>{t?.title ?? row.placeholder?.title ?? 'Unknown track'}</span>
                <span className="t-artist">{t?.artist ?? row.placeholder?.artist ?? ''}{!t && <em> · unavailable</em>}</span>
              </span>
            </span>
            <span className="c-album" title={t?.album}>{t?.album ?? ''}</span>
            <span className="c-src">{t ? <SourceBadge track={t} /> : <span className="badge badge-missing">offline</span>}</span>
            <span className="c-dur">{formatDuration(t?.durationSec)}</span>
            <span className="c-act">
              {props.rowExtra?.(row, i)}
              {t && <TrackActions tracks={[t]} extra={props.menuExtra ? (close) => props.menuExtra!(row, i, close) : undefined} />}
            </span>
          </div>
        );
      })}
    </div>
  );
}

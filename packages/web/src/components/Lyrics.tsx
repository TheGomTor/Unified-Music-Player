import { useEffect, useRef, useState } from 'react';
import { activeLyricLine, type LyricsAnswer, type Track } from '@ump/core';
import { usePlayer, usePlayerState } from '../player/PlayerContext';
import { loadLyrics } from './lyricsCache';

const SOURCE_NOTE = { lrclib: 'Lyrics from LRCLIB', file: 'Lyrics from the song file', lrc: 'Lyrics from the .lrc file' } as const;

/**
 * The current song's lyrics in Now Playing. Synced lyrics highlight the line being sung and keep it in view
 * (unless you've just scrolled yourself); tapping a line jumps there. Plain lyrics just scroll.
 */
export function LyricsPanel({ track }: { track: Track }) {
  const player = usePlayer();
  const s = usePlayerState();
  const [answer, setAnswer] = useState<LyricsAnswer | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const userScrolledAt = useRef(0);

  useEffect(() => {
    let live = true;
    setAnswer(null);
    void loadLyrics(track).then((a) => { if (live) setAnswer(a); });
    return () => { live = false; };
  }, [track.id]);

  const lyrics = answer?.lyrics ?? null;
  const time = s.engine.trackId === track.id ? s.engine.currentTime : 0;
  const active = lyrics?.synced ? activeLyricLine(lyrics.lines, time) : -1;

  useEffect(() => {
    if (active < 0 || Date.now() - userScrolledAt.current < 4000) return;
    const el = list.current?.querySelector<HTMLElement>(`[data-line="${active}"]`);
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [active]);

  if (!answer) return <div className="lyrics-empty muted">Looking for lyrics…</div>;
  if (!lyrics) {
    const msg = answer.status === 'none' ? 'No lyrics found for this song.'
      : answer.status === 'off' ? answer.message ?? 'Looking up lyrics online is off.'
      : `Couldn't look up lyrics${answer.message ? `: ${answer.message}` : ''}. Try again later.`;
    return <div className="lyrics-empty muted">{msg}</div>;
  }
  if (lyrics.instrumental) return <div className="lyrics-empty muted">♪ Instrumental ♪</div>;

  const markScroll = () => { userScrolledAt.current = Date.now(); };
  return (
    <div className={`lyrics${lyrics.synced ? ' synced' : ''}`} ref={list} onWheel={markScroll} onTouchMove={markScroll}>
      {lyrics.lines.map((l, i) => lyrics.synced ? (
        <button key={i} type="button" data-line={i} className={`lyric-line${i === active ? ' on' : i < active ? ' past' : ''}`}
          onClick={() => { player.seek(l.time ?? 0); if (s.engine.status !== 'playing') player.play(); userScrolledAt.current = 0; }}>
          {l.text || '♪'}
        </button>
      ) : (
        <p key={i} className="lyric-line plain">{l.text || ' '}</p>
      ))}
      <p className="lyrics-source muted small">{SOURCE_NOTE[lyrics.source]}</p>
    </div>
  );
}

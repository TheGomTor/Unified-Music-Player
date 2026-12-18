import { useEffect, useState, type ReactNode } from 'react';
import { Logo } from '../ui/Logo';
import type { Track } from '@ump/core';
import type { TracksQuery } from '../backend/types';
import { backend } from '../backend';
import { usePlayer } from '../player/PlayerContext';
import { Icon } from '../ui/icons';
import { goBack } from '../ui/router';
import { useTrackMenu } from '../ui/TrackMenu';
import { logError } from '../log/errorLog';

/** Page title row; `back` shows a back arrow (detail pages). */
/** Small app logo + name above the title of the main tabs (Home, Search, Library, YouTube, Spotify). */
export function Brand() {
  return (
    <div className="brand-line" aria-hidden="true">
      <Logo size={20} />
      <span>Tunebridge</span>
    </div>
  );
}

export function PageHead({ title, back, actions, sub, brand }: { title?: string; back?: string; actions?: ReactNode; sub?: ReactNode; brand?: boolean }) {
  const head = (
    <header className="page-head">
      {back !== undefined && <button className="icon-btn back" onClick={() => goBack(back)} aria-label="Back"><Icon name="chevronLeft" size={26} /></button>}
      {title && <div className="page-title"><h1>{title}</h1>{sub}</div>}
      <div className="grow" />
      {actions}
    </header>
  );
  return brand ? <div className="page-head-wrap"><Brand />{head}</div> : head;
}

/** Every song a library query finds, page by page (a page on screen holds only the first 200). */
export async function allTracks(query: Omit<TracksQuery, 'limit' | 'offset'>): Promise<Track[]> {
  const out: Track[] = [];
  for (;;) {
    const page = await backend.tracks({ ...query, limit: 1000, offset: out.length });
    out.push(...page.tracks);
    if (!page.tracks.length || out.length >= page.total) return out;
  }
}

/**
 * Play / Shuffle / ⋯ row for albums, artists, playlists and lists of songs. `loadAll` gives every song when `tracks` is only
 * the part loaded on screen, so Play and Shuffle take the whole list.
 */
export function PlayRow({ tracks, title, subtitle, extra, loadAll }: { tracks: Track[]; title: string; subtitle?: string; extra?: ReactNode; loadAll?: () => Promise<Track[]> }) {
  const player = usePlayer();
  const openMenu = useTrackMenu();
  const n = tracks.length;
  const whole = async () => (loadAll ? loadAll().catch(() => tracks) : tracks);
  return (
    <div className="play-row">
      <button className="play-btn lg accent" disabled={!n} onClick={async () => { const all = await whole(); player.setShuffle(false); player.playTracks(all, 0); }} aria-label={`Play ${title}`}><Icon name="play" size={28} /></button>
      <button className="pill" disabled={!n} onClick={async () => player.shuffleTracks(await whole())}><Icon name="shuffle" size={18} /> Shuffle</button>
      {extra}
      <button className="icon-btn" disabled={!n} aria-label="More actions" onClick={() => openMenu({ tracks, title, subtitle, allowRemove: false })}><Icon name="more" /></button>
    </div>
  );
}

/** Load something async with loading/error state; reloads when deps change. */
export function useLoad<T>(fn: (signal: AbortSignal) => Promise<T>, deps: unknown[]): { data: T | null; error: string | null; loading: boolean } {
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  useEffect(() => {
    const ac = new AbortController();
    setState((s) => ({ ...s, loading: true }));
    fn(ac.signal)
      .then((data) => { if (!ac.signal.aborted) setState({ data, error: null, loading: false }); })
      .catch((e) => { if (!ac.signal.aborted && e?.name !== 'AbortError') logError('page', e); if (!ac.signal.aborted && e?.name !== 'AbortError') setState((s) => ({ ...s, error: (e as Error).message, loading: false })); });
    return () => ac.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}

export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
export function formatLong(sec: number) {
  const m = Math.round(sec / 60);
  return m >= 60 ? `${Math.floor(m / 60)} hr ${m % 60} min` : `${m} min`;
}

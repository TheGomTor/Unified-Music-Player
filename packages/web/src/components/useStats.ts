import { useCallback, useEffect, useState } from 'react';
import type { TrackStats } from '@ump/core';
import { backend } from '../backend';
import { logError } from '../log/errorLog';

/** Songs whose play count or rating changed: open views reload theirs. */
const listeners = new Set<(id: string) => void>();
export function notifyStats(trackId: string) { for (const l of listeners) l(trackId); }
/** Called after any play count or rating changes (e.g. to refresh smart playlists). Returns an unsubscribe. */
export function onStatsChange(fn: (id: string) => void): () => void { listeners.add(fn); return () => { listeners.delete(fn); }; }

const EMPTY: TrackStats = { plays: 0, skips: 0, lastPlayed: null, rating: 0 };

/** A song's play count, skips and rating, kept up to date; `rate(n)` sets 1–5 stars (0 clears). */
export function useTrackStats(trackId: string | null) {
  const [stats, setStats] = useState<TrackStats | null>(null);
  useEffect(() => {
    if (!trackId) { setStats(null); return; }
    let live = true;
    const load = () => backend.trackStats([trackId]).then((r) => { if (live) setStats(r[trackId] ?? EMPTY); }, () => { if (live) setStats(EMPTY); });
    setStats(null);
    void load();
    const onChange = (id: string) => { if (id === trackId) void load(); };
    listeners.add(onChange);
    return () => { live = false; listeners.delete(onChange); };
  }, [trackId]);
  const rate = useCallback(async (rating: number) => {
    if (!trackId) return;
    setStats((s) => ({ ...(s ?? EMPTY), rating }));
    try { setStats(await backend.setRating(trackId, rating)); notifyStats(trackId); }
    catch (e) { logError('library', `Couldn't save a rating: ${e instanceof Error ? e.message : e}`, trackId); }
  }, [trackId]);
  return { stats, rate };
}

export function playedText(s: TrackStats | null): string {
  if (!s) return '';
  if (!s.plays) return 'Not played yet';
  return s.plays === 1 ? 'Played once' : `Played ${s.plays} times`;
}

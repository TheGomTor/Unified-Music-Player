import { useEffect, useRef, useState } from 'react';
import type { Track } from '@ump/core';
import { backend, type SourceFilter } from '../backend';
import { useAppData } from '../AppData';
import { usePlayer } from '../player/PlayerContext';
import { useDebounced } from './common';
import { TrackTable } from './TrackTable';
import { TrackActions } from './TrackActions';
import { RemovedList } from './RemovedList';

const PAGE = 200;

export function LibraryView() {
  const player = usePlayer();
  const { stats, libraryVersion, refresh, providers } = useAppData();
  const [source, setSource] = useState<SourceFilter>(() => (localStorage.getItem('ump.source') as SourceFilter) || 'all');
  const [showRemoved, setShowRemoved] = useState(false);
  const [removedCount, setRemovedCount] = useState(0);
  useEffect(() => { backend.removedTracks().then((r) => setRemovedCount(r.tracks.length)).catch(() => {}); }, [libraryVersion]);
  const [query, setQuery] = useState('');
  const q = useDebounced(query.trim(), 200);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => { localStorage.setItem('ump.source', source); }, [source]);

  useEffect(() => {
    const ac = new AbortController();
    setLoading(true);
    backend.tracks({ q, source, limit: PAGE }, ac.signal)
      .then((p) => { setTracks(p.tracks); setTotal(p.total); setError(null); })
      .catch((e) => { if (e.name !== 'AbortError') setError(e.message); })
      .finally(() => { if (!ac.signal.aborted) setLoading(false); });
    return () => ac.abort();
  }, [q, source, libraryVersion]);

  // "/" focuses search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); searchRef.current?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const loadMore = async () => {
    setLoading(true);
    try { const p = await backend.tracks({ q, source, limit: PAGE, offset: tracks.length }); setTracks((t) => [...t, ...p.tracks]); }
    finally { setLoading(false); }
  };

  const counts: Record<SourceFilter, number | undefined> = { all: stats?.total, local: stats?.local, streaming: stats?.streaming };
  const offline = providers.filter((p) => !p.available);

  return (
    <section className="view">
      <header className="view-head">
        <h1>Library</h1>
        <div className="toolbar">
          <div className="seg" role="tablist" aria-label="Source filter">
            {(['all', 'local', 'streaming'] as SourceFilter[]).map((s) => (
              <button key={s} role="tab" aria-selected={!showRemoved && source === s} className={!showRemoved && source === s ? 'on' : ''} onClick={() => { setSource(s); setShowRemoved(false); }}>
                {s === 'all' ? 'All' : s === 'local' ? '💾 Local' : '☁ Streaming'}
                {counts[s] != null && <span className="count">{counts[s]}</span>}
              </button>
            ))}
            {(removedCount > 0 || showRemoved) && (
              <button role="tab" aria-selected={showRemoved} className={showRemoved ? 'on' : ''} onClick={() => setShowRemoved(true)} title="Songs you removed from the library">
                🗑 Removed<span className="count">{removedCount}</span>
              </button>
            )}
          </div>
 {!showRemoved && <input ref={searchRef} className="search" type="search" placeholder="Search title, artist, album…  ( / )" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search library" />}
        </div>
        {showRemoved ? <RemovedList onChanged={(n) => setRemovedCount(n)} /> : <>
        <div className="actions-row">
          <button className="btn primary" disabled={!tracks.length} onClick={() => player.playTracks(tracks, 0)}>▶ Play {q ? 'results' : 'all'}</button>
          <button className="btn" disabled={!tracks.length} onClick={() => { player.setShuffle(true); player.playTracks(tracks, Math.floor(Math.random() * tracks.length)); }}>🔀 Shuffle</button>
          <TrackActions tracks={tracks} label="Add all…" allowRemove={false} />
          <span className="muted">{loading ? 'Loading…' : `${total} track${total === 1 ? '' : 's'}`}{refresh?.running ? ' · scanning…' : ''}</span>
        </div>
        {offline.length > 0 && <div className="notice">Unavailable: {offline.map((p) => `${p.displayName} (${p.status ?? 'offline'})`).join('; ')}</div>}
        {error && <div className="notice error">{error}</div>}
        </>}
      </header>
      {!showRemoved && <>
      <TrackTable
        rows={tracks.map((t) => ({ key: t.id, track: t }))}
        onPlay={(i) => player.playTracks(tracks, i)}
        empty={q ? `No matches for "${q}".` : source === 'local' ? (backend.kind === 'device' ? 'No songs found on this phone. Allow music access, then tap "Rescan".' : 'No local tracks. Set MUSIC_DIR and click "Rescan".') : 'Library is empty — click "Rescan".'}
      />
      {tracks.length < total && <div className="more"><button className="btn" onClick={loadMore} disabled={loading}>Load more ({total - tracks.length} remaining)</button></div>}
      </>}
    </section>
  );
}

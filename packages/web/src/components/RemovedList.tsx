import { useEffect, useState } from 'react';
import { backend, type RemovedTrack } from '../backend';
import { useAppData } from '../AppData';
import { PROVIDER_LABEL } from './common';

/** Library › Removed: songs the user removed, which only come back when restored here. */
export function RemovedList({ onChanged }: { onChanged: (count: number) => void }) {
  const { reloadLibrary, toast } = useAppData();
  const [items, setItems] = useState<RemovedTrack[] | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const r = await backend.removedTracks();
    setItems(r.tracks);
    onChanged(r.tracks.length);
  };
  useEffect(() => { load().catch((e) => toast(`Couldn't load removed songs: ${(e as Error).message}`)); }, []);

  const restore = async (ids: string[] | 'all', label: string) => {
    setBusy(true);
    try {
      const r = await backend.restoreTracks(ids);
      await load();
      await reloadLibrary();
      toast(r.restored ? `Restored ${label} to the library (playlists aren't refilled)` : 'Nothing to restore');
    } catch (e) { toast(`Couldn't restore: ${(e as Error).message}`); }
    finally { setBusy(false); }
  };

  if (!items) return <div className="muted">Loading…</div>;
  return (
    <div className="removed">
      <p className="muted small">Removed songs stay hidden from the library — rescans and syncs don't bring them back. Restore puts a song back in the library; add it to playlists again yourself.</p>
      {items.length > 0 && (
        <div className="actions-row">
          <button className="btn" disabled={busy} onClick={() => { if (window.confirm(`Restore all ${items.length} removed songs?`)) restore('all', `${items.length} songs`); }}>↺ Restore all</button>
          <span className="muted">{items.length} removed</span>
        </div>
      )}
      {items.length === 0 ? <div className="empty">No removed songs.</div> : (
        <ul className="removed-list">
          {items.map((t) => (
            <li key={t.id}>
              <div className="title-stack">
                <span className="t-title">{t.title}</span>
                <span className="t-artist">{t.artist} · {t.album} · {PROVIDER_LABEL[t.providerId] ?? t.providerId}{t.available ? '' : ' · no longer in its source'}</span>
              </div>
              <button className="btn small" disabled={busy} onClick={() => restore([t.id], `"${t.title}"`)}>↺ Restore</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

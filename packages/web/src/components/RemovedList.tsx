import { useEffect, useState } from 'react';
import { backend, type RemovedTrack } from '../backend';
import { useAppData } from '../AppData';
import { Icon } from '../ui/icons';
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

  if (!items) return <div className="muted pad">Loading…</div>;
  return (
    <div className="removed">
      <p className="muted small">Removed songs stay hidden — rescans and syncs don't bring them back. Restoring puts a song back in your library; add it to playlists again yourself.</p>
      {items.length > 0 && (
        <div className="row-gap">
          <button className="pill" disabled={busy} onClick={() => { if (window.confirm(`Restore all ${items.length} removed songs?`)) restore('all', `${items.length} songs`); }}><Icon name="restore" size={16} /> Restore all</button>
        </div>
      )}
      {items.length === 0 ? <div className="empty">No removed songs.</div> : (
        <div className="list">
          {items.map((t) => (
            <div key={t.id} className="link-row static">
              <span className="pl-tile muted-tile" style={{ width: 48, height: 48 }}><Icon name={t.kind === 'local' ? 'phone' : 'cloud'} size={20} /></span>
              <span className="trow-text">
                <span className="trow-title">{t.title}</span>
                <span className="trow-sub">{t.artist} · {t.album} · {PROVIDER_LABEL[t.providerId] ?? t.providerId}{t.available ? '' : ' · no longer in its source'}</span>
              </span>
              <button className="pill small" disabled={busy} onClick={() => restore([t.id], `"${t.title}"`)}><Icon name="restore" size={16} /> Restore</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

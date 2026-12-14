import { useEffect, useState } from 'react';
import { backend, type RemovedTrack } from '../backend';
import { useAppData } from '../AppData';
import { Icon } from '../ui/icons';
import { PROVIDER_LABEL } from './common';
import { SelectBar, useSelection } from './Select';
import { AUTO_DELETE_DAYS, autoDeleteOn } from './removedAutoDelete';

const songs = (n: number) => `${n} song${n === 1 ? '' : 's'}`;

/**
 * Library › Removed: songs the user removed, which only come back when restored here. Select (tap rows) to restore or
 * delete several; Delete all; Delete is for good (phone files are deleted from the phone, after Android asks).
 */
export function RemovedList({ onChanged }: { onChanged: (count: number) => void }) {
  const { reloadLibrary, toast } = useAppData();
  const [items, setItems] = useState<RemovedTrack[] | null>(null);
  const [busy, setBusy] = useState(false);
  const sel = useSelection((items ?? []).map((t) => t.id));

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
      sel.stop();
      toast(r.restored ? `Restored ${label} to the library (playlists aren't refilled)` : 'Nothing to restore');
    } catch (e) { toast(`Couldn't restore: ${(e as Error).message}`); }
    finally { setBusy(false); }
  };

  const remove = async (ids: string[] | 'all', count: number) => {
    const hasFiles = (items ?? []).some((t) => t.kind === 'local' && (ids === 'all' || ids.includes(t.id)));
    const q = `Delete ${ids === 'all' ? `all ${songs(count)}` : songs(count)} for good?`
      + (hasFiles ? ' Your own music files among them are deleted from the phone.' : '') + ' This can\'t be undone.';
    if (!window.confirm(q)) return;
    setBusy(true);
    try {
      const r = await backend.deleteRemoved(ids);
      await load();
      sel.stop();
      toast(r.deleted
        ? `Deleted ${songs(r.deleted)}${r.kept ? `; ${songs(r.kept)} kept (not allowed to delete the files)` : ''}`
        : r.kept ? `Nothing deleted: not allowed to delete the files` : 'Nothing to delete');
    } catch (e) { toast(`Couldn't delete: ${(e as Error).message}`); }
    finally { setBusy(false); }
  };

  if (!items) return <div className="muted pad">Loading…</div>;
  const picked = [...(sel.selected ?? [])];
  return (
    <div className="removed">
      <p className="muted small">
        Removed songs stay hidden — rescans and syncs don't bring them back. Restoring puts a song back in your library; add it to playlists again yourself.
        {' '}{autoDeleteOn()
          ? `Songs are deleted for good ${AUTO_DELETE_DAYS} days after removal (Settings › Removed songs).`
          : 'Automatic deleting is off (Settings › Removed songs).'}
      </p>
      {items.length > 0 && (sel.selected
        ? <SelectBar sel={sel} noun="songs" action="Delete" icon="trash" busy={busy}
            onAction={() => void remove(picked, picked.length)}
            extra={{ action: 'Restore', icon: 'restore', onAction: () => void restore(picked, songs(picked.length)) }} />
        : (
          <div className="row-gap">
            <button className="pill" disabled={busy} onClick={sel.start}><Icon name="check" size={16} /> Select</button>
            <button className="pill" disabled={busy} onClick={() => { if (window.confirm(`Restore all ${items.length} removed songs?`)) void restore('all', songs(items.length)); }}><Icon name="restore" size={16} /> Restore all</button>
            <button className="pill danger" disabled={busy} onClick={() => void remove('all', items.length)}><Icon name="trash" size={16} /> Delete all</button>
          </div>
        ))}
      {items.length === 0 ? <div className="empty">No removed songs.</div> : (
        <div className="list">
          {items.map((t) => {
            const ticked = sel.selected?.has(t.id) ?? false;
            const body = <>
              {sel.selected && <span className={`trow-check${ticked ? ' on' : ''}`} aria-hidden="true">{ticked && <Icon name="check" size={16} strokeWidth={3} />}</span>}
              <span className="pl-tile muted-tile" style={{ width: 48, height: 48 }}><Icon name={t.kind === 'local' ? 'phone' : 'cloud'} size={20} /></span>
              <span className="trow-text">
                <span className="trow-title">{t.title}</span>
                <span className="trow-sub">{t.artist} · {t.album} · {PROVIDER_LABEL[t.providerId] ?? t.providerId}{t.available ? '' : ' · no longer in its source'}</span>
              </span>
            </>;
            return sel.selected
              ? <button key={t.id} className={`link-row${ticked ? ' selected' : ''}`} aria-pressed={ticked} onClick={() => sel.toggle(t.id)}>{body}</button>
              : (
                <div key={t.id} className="link-row static">
                  {body}
                  <button className="pill small" disabled={busy} onClick={() => void restore([t.id], `"${t.title}"`)}><Icon name="restore" size={16} /> Restore</button>
                </div>
              );
          })}
        </div>
      )}
    </div>
  );
}

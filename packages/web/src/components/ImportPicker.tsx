import { useEffect, useState } from 'react';
import type { ImportChoice, ImportProgress, PlaylistImporter } from '../backend';
import { useAppData } from '../AppData';
import { Sheet } from '../ui/Sheet';
import { useBackLayer } from '../ui/layers';
import { Icon } from '../ui/icons';
import { plural } from '../pages/shared';
import { ErrorNotice } from './ErrorNotice';

/**
 * Lists the user's liked songs and playlists on Spotify/YouTube with tick boxes; only the ticked ones are imported.
 * Nothing is ticked at first. Imported playlists show up in Playlists with the service's mark.
 */
export function ImportPicker({ open, onClose, source, service }: { open: boolean; onClose: () => void; source: PlaylistImporter; service: string }) {
  const { toast, reloadPlaylists, refreshLikes } = useAppData();
  const [choices, setChoices] = useState<ImportChoice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  useBackLayer(open, () => { if (!busy) onClose(); });
  useEffect(() => {
    if (!open) return;
    let live = true;
    setChoices(null); setError(null); setPicked(new Set());
    source.importChoices().then((c) => { if (live) setChoices(c); }, (e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [open, source]);

  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const run = async () => {
    setBusy(true);
    try {
      const r = await source.importSelected([...picked]);
      await Promise.all([reloadPlaylists(), refreshLikes()]).catch(() => {});
      const parts = [r.playlists ? plural(r.playlists, 'playlist') : '', r.likes ? plural(r.likes, 'new liked song') : ''].filter(Boolean);
      const skipped = r.skipped ?? [];
      // Songs hidden here (removed, or blocked by YouTube) keep their place: swapped for a working copy, else unavailable.
      const notes = [r.replaced ? `${plural(r.replaced, 'song')} swapped for a working copy` : '', r.unavailable ? `${plural(r.unavailable, 'song')} unavailable` : ''].filter(Boolean);
      const extra = notes.length ? `. ${notes.join(', ')}` : '';
      if (skipped.length) {
        // Keep the sheet open so it's clear which ones didn't come across, and why.
        if (parts.length) toast(`Imported ${parts.join(' and ')} from ${service}${extra}`);
        setError(`${skipped.length === 1 ? `"${skipped[0].name}" couldn't be imported` : `${skipped.length} playlists couldn't be imported: ${skipped.map((x) => `"${x.name}"`).join(', ')}`}. ${skipped[0].reason}`);
        return;
      }
      toast(parts.length ? `Imported ${parts.join(' and ')} from ${service}${extra}` : `Up to date with ${service}${extra}`);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(false); }
  };
  const all = choices?.length ? choices.every((c) => picked.has(c.id)) : false;

  return (
    <Sheet open={open} onDismiss={() => { if (!busy) onClose(); }} label={`Import from ${service}`}>
      <h2 className="sheet-title">Import from {service}</h2>
      <p className="muted small import-hint">Tick what to add. Playlists go to Library › Playlists, liked songs to your Liked songs. Nothing is added automatically: to get later changes, import a playlist again or tap Update on its page.</p>
      {!choices && !error && <p className="muted small import-hint">Loading your {service} library…</p>}
      {error && <ErrorNotice message={error} />}
      {choices && (
        <>
          <label className="import-row import-all"><input type="checkbox" checked={all} onChange={() => setPicked(all ? new Set() : new Set(choices.map((c) => c.id)))} /> <span className="grow">Select all</span></label>
          <div className="import-list">
            {choices.map((c) => (
              <label key={c.id} className="import-row">
                <input type="checkbox" checked={picked.has(c.id)} onChange={() => toggle(c.id)} disabled={busy} />
                <Icon name={c.id === 'liked' ? 'heartFill' : 'queue'} size={18} />
                <span className="grow">
                  <span className="strong">{c.name}</span>
                  <span className="muted small">{[c.count !== null ? plural(c.count, 'song') : '', c.imported ? (c.id === 'liked' ? 'imported before' : 'in your playlists — importing updates it') : ''].filter(Boolean).join(' · ')}</span>
                </span>
              </label>
            ))}
            {choices.length === 1 && <p className="muted small import-hint">No playlists found in your {service} library.</p>}
          </div>
        </>
      )}
      <div className="import-actions">
        <button className="pill" disabled={busy} onClick={onClose}>Cancel</button>
        <button className="pill accent" disabled={busy || !picked.size} onClick={() => void run()}>{busy ? 'Importing…' : picked.size ? `Import (${picked.size})` : 'Import'}</button>
      </div>
    </Sheet>
  );
}

/** "Imported … · Choose what to import" for a Settings card. */
export function ImportSection({ source, service, sync }: { source: PlaylistImporter; service: string; sync: ImportProgress }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <p className="muted small">
        {sync.running ? `Importing… ${sync.progress ?? ''}`
          : sync.at ? `In the app: ${plural(sync.playlists, 'imported playlist')}. Last import ${new Date(sync.at).toLocaleString()}.`
          : `Nothing imported from ${service} yet. Choose which playlists (and liked songs) to add.`}
      </p>
      <div className="actions-row"><button className="pill" disabled={sync.running} onClick={() => setOpen(true)}><Icon name="plus" size={16} /> Choose what to import</button></div>
      <ImportPicker open={open} onClose={() => setOpen(false)} source={source} service={service} />
    </>
  );
}

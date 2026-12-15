import { useEffect, useState, type FormEvent } from 'react';
import { canEditTagsOf, isAddedFolderSong, type Track } from '@ump/core';
import { backend } from '../backend';
import { useAppData } from '../AppData';
import { logError } from '../log/errorLog';
import { Sheet } from '../ui/Sheet';
import { plural } from '../pages/shared';

/** Songs whose info can be written into the file: phone / computer files of a supported type (not yet songs from added folders). */
export function canEditInFile(t: Track) {
  return t.providerId === 'local' && canEditTagsOf(t.format) && !isAddedFolderSong(t.sourceId);
}

/** The value every song shares, or '' when they differ. */
function common(tracks: Track[], k: 'artist' | 'album') {
  const first = tracks[0]?.[k] ?? '';
  return tracks.every((t) => t[k] === first) ? first : '';
}

/**
 * Edit the artist and album of several songs at once. A field left as it was keeps each song's own
 * value. Only files of your own are changed; the rest are listed in the message.
 */
export function BatchEditSheet({ tracks, open, onDismiss, onDone }: {
  tracks: Track[]; open: boolean; onDismiss: () => void; onDone?: (updated: Track[]) => void;
}) {
  const { toast, reloadLibrary } = useAppData();
  const editable = tracks.filter(canEditInFile);
  const [artist, setArtist] = useState('');
  const [album, setAlbum] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const startArtist = common(editable, 'artist');
  const startAlbum = common(editable, 'album');
  useEffect(() => {
    if (!open) return;
    setArtist(startArtist); setAlbum(startAlbum); setError(null); setBusy(false);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const change = {
    ...(artist.trim() && artist.trim() !== startArtist ? { artist: artist.trim() } : {}),
    ...(album.trim() && album.trim() !== startAlbum ? { album: album.trim() } : {}),
  };
  const changed = Object.keys(change).length > 0;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!changed || !editable.length) return;
    setBusy(true); setError(null);
    try {
      const r = await backend.editTagsMany(editable, change);
      await reloadLibrary();
      const skipped = tracks.length - editable.length + r.failed.length;
      for (const f of r.failed) logError('tags', `Couldn't edit ${f.track.title}: ${f.error}`);
      toast(`Saved ${plural(r.updated.length, 'song')}${skipped ? ` · ${skipped} couldn't be changed` : ''}`);
      onDismiss();
      onDone?.(r.updated);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  const others = tracks.length - editable.length;
  return (
    <Sheet open={open} onDismiss={() => { if (!busy) onDismiss(); }} label="Edit info">
      <form className="fields" onSubmit={(e) => void save(e)}>
        <h2 className="sheet-title">Edit info · {plural(editable.length, 'song')}</h2>
        {!editable.length ? <p className="muted small">None of these songs can be edited: only music files of your own (MP3, FLAC, Ogg, M4A, WAV) can.</p> : <>
          <label>Artist
            <input value={artist} maxLength={500} disabled={busy} autoCapitalize="words" placeholder="Keep each song's own"
              onChange={(e) => setArtist(e.target.value)} />
          </label>
          <label>Album
            <input value={album} maxLength={500} disabled={busy} autoCapitalize="words" placeholder="Keep each song's own"
              onChange={(e) => setAlbum(e.target.value)} />
          </label>
          <p className="muted small">
            Saved into the music files, so other apps see it too. Each song keeps its own title.
            {backend.kind === 'device' ? ' Android will ask you once to allow the changes.' : ''}
            {others > 0 ? ` ${plural(others, 'song')} from streaming or of another file type will be left as they are.` : ''}
          </p>
        </>}
        {error && <p className="error small" role="alert">{error}</p>}
        <div className="actions-row">
          <button type="button" className="pill" onClick={onDismiss} disabled={busy}>Cancel</button>
          <button type="submit" className="pill accent" disabled={busy || !changed || !editable.length}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Sheet>
  );
}

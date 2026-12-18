import { useCallback, useEffect, useState } from 'react';
import { backend } from '../backend';
import { nativeDiagnostics } from '../backend/native';
import type { SharedPlaylistInfo } from '../backend/sharedPlaylists';
import { useAppData } from '../AppData';
import { Sheet } from '../ui/Sheet';
import { Icon } from '../ui/icons';
import { go, href } from '../ui/router';
import { ErrorNotice } from './ErrorNotice';

const ago = (at: number | null) => {
  if (!at) return 'not synced yet';
  const s = Math.round((Date.now() - at) / 1000);
  return s < 60 ? 'synced just now' : s < 3600 ? `synced ${Math.round(s / 60)} min ago` : `synced ${new Date(at).toLocaleString()}`;
};

/** Hands the invite to Android's share sheet (WhatsApp, e-mail…), else the browser's share, else copies it. */
export async function shareInvite(name: string, link: string, toast: (m: string) => void) {
  const text = `Join my Tunebridge playlist "${name}": in Tunebridge, open Library › Playlists › Join a shared playlist and paste this link:\n${link}`;
  try {
    if (nativeDiagnostics?.shareLink) { await nativeDiagnostics.shareLink({ text, title: `Share "${name}"` }); return; }
    if (navigator.share) { await navigator.share({ title: name, text }); return; }
  } catch (e) { if ((e as Error).name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(link); toast('Invite link copied'); }
  catch { window.prompt('Copy this link and send it', link); }
}

/** A shared playlist's line on its page: who's in it, when it last synced, Invite and Sync now. */
export function SharedPanel({ playlistId, name, onSynced }: { playlistId: number; name: string; onSynced: () => void }) {
  const shared = backend.shared;
  const { toast } = useAppData();
  const [info, setInfo] = useState<SharedPlaylistInfo | null>(null);
  const read = useCallback(() => { void shared?.info(playlistId).then(setInfo); }, [shared, playlistId]);
  useEffect(() => {
    if (!shared) return;
    read();
    const off = shared.subscribe(read);
    // Opening the playlist checks for the others' changes.
    void shared.info(playlistId).then((i) => i && shared.syncOne(i.folderId)).then(onSynced);
    return off;
  }, [shared, playlistId, read, onSynced]);
  if (!shared || !info) return null;
  const others = info.members.filter((m) => !m.me).map((m) => m.name);
  const needsSignIn = Boolean(info.error && /sign in/i.test(info.error));
  return (
    <div className="shared-panel">
      <span className="muted small">
        <Icon name="shared" size={14} /> {others.length ? `You and ${others.join(', ')}` : 'Only you so far: invite others'}
        {' · '}{info.syncing ? 'syncing…' : info.pending ? 'saving your changes…' : ago(info.syncedAt)}
      </span>
      {info.error && <ErrorNotice message={info.error} />}
      <div className="row-gap">
        <button className="pill" onClick={() => void shareInvite(name, info.link, toast)}><Icon name="shared" size={16} /> Invite</button>
        {needsSignIn
          ? <button className="pill accent" onClick={() => void shared.signIn().then(onSynced, (e) => toast(`Couldn't sign in: ${(e as Error).message}`))}>Sign in to Google</button>
          : <button className="pill" disabled={info.syncing} onClick={() => void shared.syncOne(info.folderId).then(onSynced)}><Icon name="refresh" size={16} className={info.syncing ? 'spin' : ''} /> Sync now</button>}
      </div>
    </div>
  );
}

/** "Share with others": explains what happens, then makes the playlist shared and offers the invite. */
export function ShareSheet({ open, playlistId, name, onClose, onShared }: { open: boolean; playlistId: number; name: string; onClose: () => void; onShared: () => void }) {
  const { toast } = useAppData();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  useEffect(() => { if (open) { setError(null); setLink(null); } }, [open]);
  const share = async () => {
    if (!backend.shared) return;
    setBusy(true); setError(null);
    try { setLink(await backend.shared.share(playlistId, name)); onShared(); }
    catch (e) { setError(`Couldn't share the playlist: ${(e as Error).message}`); }
    finally { setBusy(false); }
  };
  return (
    <Sheet open={open} onDismiss={() => { if (!busy) onClose(); }} label="Share playlist">
      <div className="fields">
        <h2 className="sheet-title">Share "{name}"</h2>
        {link ? <>
          <p>It's shared. Send the link to the people who should edit it with you. They open it in Tunebridge (Library › Playlists › Join a shared playlist).</p>
          <div className="row-gap">
            <button className="pill accent" onClick={() => void shareInvite(name, link, toast)}><Icon name="shared" size={16} /> Send the link</button>
            <button className="pill" onClick={onClose}>Done</button>
          </div>
        </> : <>
          <p className="muted small">
            Everyone you invite can add, remove and reorder songs, and sees the others' changes (when the app opens and every 2 minutes).
            The playlist is kept in a new folder in your Google Drive that anyone with its link can edit.
          </p>
          <p className="muted small">
            Google will ask you to allow Tunebridge to see and edit your Drive files (it only touches the shared playlist folders).
            The people you invite need Tunebridge, a Google account, and to be on your Google Cloud project's list of test users.
          </p>
          <p className="muted small">Songs from your phone's own files play for others only if they have the same song; streaming songs play for everyone.</p>
          {error && <ErrorNotice message={error} />}
          <div className="row-gap">
            <button className="pill accent" disabled={busy} onClick={() => void share()}>{busy ? 'Sharing…' : 'Share'}</button>
            <button className="pill" disabled={busy} onClick={onClose}>Cancel</button>
          </div>
        </>}
      </div>
    </Sheet>
  );
}

/** Library › Playlists › Join a shared playlist. */
export function JoinSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { reloadPlaylists, toast } = useAppData();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (open) { setText(''); setError(null); } }, [open]);
  const join = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!backend.shared || !text.trim()) return;
    setBusy(true); setError(null);
    try {
      const id = await backend.shared.join(text);
      await reloadPlaylists();
      toast('Joined the shared playlist');
      onClose();
      go(href.playlist(id));
    } catch (err) { setError(`Couldn't join: ${(err as Error).message}`); }
    finally { setBusy(false); }
  };
  return (
    <Sheet open={open} onDismiss={() => { if (!busy) onClose(); }} label="Join a shared playlist">
      <form className="fields" onSubmit={(e) => void join(e)}>
        <h2 className="sheet-title">Join a shared playlist</h2>
        <label>Link you were sent
          <input value={text} disabled={busy} placeholder="https://drive.google.com/drive/folders/…" autoCapitalize="off" autoCorrect="off"
            onChange={(e) => setText(e.target.value)} />
        </label>
        <p className="muted small">Google will ask you to allow Tunebridge to see and edit your Drive files, so it can save your changes to the playlist.</p>
        {error && <ErrorNotice message={error} />}
        <div className="row-gap">
          <button className="pill accent" type="submit" disabled={busy || !text.trim()}>{busy ? 'Joining…' : 'Join'}</button>
          <button className="pill" type="button" disabled={busy} onClick={onClose}>Cancel</button>
        </div>
      </form>
    </Sheet>
  );
}

import { useState } from 'react';
import { Fold } from './Fold';
import { backupFileName, describeBackupResult, makeBackup, mergeUiSettings, parseBackup } from '@ump/core';
import { backend } from '../backend';
import { nativeDiagnostics } from '../backend/native';
import { useAppData } from '../AppData';
import { logError } from '../log/errorLog';
import { pickTextFile, shareFile } from '../ui/shareFile';

/**
 * App settings (localStorage) that go in a backup. Left out: the queue, the error log, Spotify's sign-in
 * step and the one-time battery question, which belong to this device.
 */
export const BACKUP_UI_KEYS = [
  'ump.sound.v1', 'ump.songSort.v1', 'ump.endless.v1', 'ump.removedAutoDelete.v1', 'ump.streamingOn.v1', 'ump.ytKeepScreenOn.v1', 'ump.ytLockScreen.v1', 'ump.ytFloatCorner.v1',
  'ump.history.v1', 'ump.recentClearedAt.v1', 'ump.recentSearches', 'ump.libtab', 'ump.source',
  'ump.radio.v1', 'ump.podcasts.v1', 'ump.podcastPos.v1', 'ump.theme.v1', 'ump.colors.v1', 'ump.radioPlayed.v1', 'ump.lyricsTheme.v1', 'ump.visualizer.v1',
];

function uiSettings(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of BACKUP_UI_KEYS) { const v = localStorage.getItem(k); if (v != null) out[k] = v; }
  return out;
}

/** Settings › Backup: one file with playlists, likes, Removed, play counts, ratings, smart playlists and settings. */
export function BackupCard() {
  const { reloadLibrary, toast } = useAppData();
  const [busy, setBusy] = useState<null | 'backup' | 'restore'>(null);
  const [last, setLast] = useState<string | null>(null);

  const backUp = async () => {
    setBusy('backup');
    try {
      const info = await nativeDiagnostics?.info().catch(() => null);
      const now = new Date().toISOString();
      const file = makeBackup(await backend.exportBackup(), uiSettings(), now, info ? `Tunebridge ${info.app} (Android ${info.android})` : `Tunebridge (${backend.kind === 'server' ? 'computer' : 'browser'})`);
      await shareFile({ text: JSON.stringify(file), fileName: backupFileName(now), mimeType: 'application/json', title: 'Tunebridge backup' });
    } catch (e) { toast(`Couldn't make the backup: ${(e as Error).message}`); }
    finally { setBusy(null); }
  };

  const restore = async () => {
    const picked = await pickTextFile('.json,application/json');
    if (!picked) return;
    let file;
    try { file = parseBackup(picked.text); } catch (e) { toast(`Can't restore: ${(e as Error).message}`); return; }
    const made = file.createdAt ? new Date(file.createdAt).toLocaleString() : 'an unknown date';
    if (!window.confirm(`Restore the backup from ${made}?\n\nWhat's missing here is added: playlists, likes, play counts, ratings, smart playlists and settings. Nothing in the app is deleted or replaced.`)) return;
    setBusy('restore');
    try {
      const r = await backend.importBackup(file.data);
      const ui = mergeUiSettings((k) => localStorage.getItem(k), Object.fromEntries(Object.entries(file.ui).filter(([k]) => BACKUP_UI_KEYS.includes(k))));
      for (const [k, v] of Object.entries(ui)) localStorage.setItem(k, v);
      r.settings += Object.keys(ui).length;
      await reloadLibrary();
      const msg = `Restored: ${describeBackupResult(r)}.`;
      setLast(msg);
      toast(msg);
      if (Object.keys(ui).length && window.confirm('Some settings were restored. Restart the app now to use them?')) window.location.reload();
    } catch (e) {
      logError('app', e);
      toast(`Couldn't restore the backup: ${(e as Error).message}`);
    } finally { setBusy(null); }
  };

  return (
    <Fold id="backup" title="Backup">
      <p className="muted small">
        One file with your playlists, liked songs and albums, removed songs, play counts, ratings, smart playlists, saved
        Spotify/YouTube songs and settings (sound, EQ presets, switches). Your music files aren't in it, and neither are
        passwords, keys or sign-ins.
      </p>
      <div className="row-gap">
        <button className="pill accent" disabled={busy !== null} onClick={() => void backUp()}>{busy === 'backup' ? 'Making the backup…' : 'Back up now'}</button>
        <button className="pill" disabled={busy !== null} onClick={() => void restore()}>{busy === 'restore' ? 'Restoring…' : 'Restore from a file'}</button>
      </div>
      <p className="muted small">Back up now opens the share menu: save the file to Google Drive, Files or e-mail it to yourself. Restoring adds what's missing and keeps everything already here.</p>
      {last && <p className="small">{last}</p>}
    </Fold>
  );
}

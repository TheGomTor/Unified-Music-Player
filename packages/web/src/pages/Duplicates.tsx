import { useEffect, useMemo, useState } from 'react';
import { formatDuration, type DuplicateGroup, type TrackStats } from '@ump/core';
import { backend } from '../backend';
import { useAppData } from '../AppData';
import { usePlayer } from '../player/PlayerContext';
import { Artwork, PROVIDER_LABEL } from '../components/common';
import { Icon } from '../ui/icons';
import { href } from '../ui/router';
import { PageHead, plural } from './shared';
import { logError } from '../log/errorLog';
import { ErrorNotice } from '../components/ErrorNotice';

const KEEP_ALL = '';

/**
 * Library › Songs › Find duplicates: the same song more than once (title, artist and length). For each
 * one the best copy is picked to keep (a file of your own, then the best format, then the most played);
 * the user can pick another or "Keep all". Removing moves playlist places, likes and play counts to the kept copy.
 */
export function DuplicatesPage() {
  const player = usePlayer();
  const { libraryVersion, reloadLibrary, reloadPlaylists, refreshLikes, toast } = useAppData();
  const [groups, setGroups] = useState<DuplicateGroup[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stats, setStats] = useState<Record<string, TrackStats>>({});
  const [keep, setKeep] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    backend.duplicates().then(async (g) => {
      if (!live) return;
      setGroups(g);
      setKeep(Object.fromEntries(g.map((x) => [x.key, x.keep])));
      const s = await backend.trackStats(g.flatMap((x) => x.tracks.map((t) => t.id))).catch(() => ({}));
      if (live) setStats(s);
    }, (e) => { if (live) setError((e as Error).message); });
    return () => { live = false; };
  }, [libraryVersion]);

  const merges = useMemo(() => (groups ?? []).flatMap((g) => {
    const k = keep[g.key];
    return k ? [{ keep: k, remove: g.tracks.filter((t) => t.id !== k).map((t) => t.id) }] : [];
  }), [groups, keep]);
  const copies = merges.reduce((n, m) => n + m.remove.length, 0);

  const removeCopies = async () => {
    if (!copies) return;
    if (!window.confirm(`Remove ${copies === 1 ? '1 extra copy' : `${copies} extra copies`}?\n\nPlaylists, likes and play counts move to the copies you keep. Files aren't deleted, and Library › Removed can bring the copies back.`)) return;
    setBusy(true);
    try {
      const r = await backend.mergeDuplicates(merges);
      player.removeTracks(merges.flatMap((m) => m.remove));
      await Promise.all([reloadLibrary(), reloadPlaylists(), refreshLikes()]);
      toast(`Removed ${r.removed === 1 ? '1 copy' : `${r.removed} copies`} — restore from Library › Removed`);
    } catch (e) {
      logError('library', `Couldn't remove duplicates: ${(e as Error).message}`);
      toast(`Couldn't remove the copies: ${(e as Error).message}`);
    } finally { setBusy(false); }
  };

  return (
    <div className="page duplicates">
      <PageHead back={href.library('songs')} title="Duplicates" />
      {error && <ErrorNotice message={error} />}
      {!groups && !error && <div className="muted pad">Looking for duplicates…</div>}
      {groups && !groups.length && <div className="empty">No duplicates found. Every song is in your library once.</div>}
      {groups && groups.length > 0 && <>
        <p className="muted pad-x">
          {plural(groups.length, 'song')} {groups.length === 1 ? 'is' : 'are'} in your library more than once.
          The best copy is picked to keep; tap another to keep that one instead.
        </p>
        <div className="dup-actions">
          <button className="pill accent" disabled={busy || !copies} onClick={() => void removeCopies()}>
            <Icon name="trash" size={16} /> {busy ? 'Removing…' : `Remove ${copies === 1 ? '1 extra copy' : `${copies} extra copies`}`}
          </button>
        </div>
        <div className="dup-groups">
          {groups.map((g) => {
            const first = g.tracks[0];
            const chosen = keep[g.key] ?? KEEP_ALL;
            return (
              <section key={g.key} className="dup-group" aria-label={`${first.title} – ${first.artist}`}>
                <h3 className="dup-head"><span className="ellipsis">{first.title}</span><span className="muted small ellipsis">{first.artist}</span></h3>
                {g.tracks.map((t) => {
                  const plays = stats[t.id]?.plays ?? 0;
                  const on = chosen === t.id;
                  return (
                    <label key={t.id} className={`dup-copy${on ? ' on' : ''}`}>
                      <input type="radio" name={g.key} checked={on} onChange={() => setKeep((k) => ({ ...k, [g.key]: t.id }))} />
                      <Artwork track={t} size={44} />
                      <span className="trow-text">
                        <span className="trow-title ellipsis">{t.album || t.title}</span>
                        <span className="trow-sub ellipsis">{[PROVIDER_LABEL[t.providerId] ?? t.providerId, t.format?.toUpperCase(), formatDuration(t.durationSec), plays ? `played ${plural(plays, 'time')}` : null].filter(Boolean).join(' · ')}</span>
                      </span>
                      <span className={`dup-tag${on ? ' keep' : ''}`}>{on ? 'Keep' : chosen ? 'Remove' : ''}</span>
                    </label>
                  );
                })}
                <label className={`dup-copy all${chosen === KEEP_ALL ? ' on' : ''}`}>
                  <input type="radio" name={g.key} checked={chosen === KEEP_ALL} onChange={() => setKeep((k) => ({ ...k, [g.key]: KEEP_ALL }))} />
                  <span className="trow-text"><span className="trow-title">Keep all copies</span><span className="trow-sub">Not a duplicate, or you want both</span></span>
                </label>
              </section>
            );
          })}
        </div>
      </>}
    </div>
  );
}

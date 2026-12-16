import { useEffect, useState } from 'react';
import { Fold } from './Fold';
import { backend } from '../backend';
import type { StorageUse } from '../backend/types';
import { useAppData } from '../AppData';
import { logError } from '../log/errorLog';

/** 1536 → "1.5 KB". */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = n / 1024, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

/** Settings › Storage: what Tunebridge keeps on the phone, Clear caches and Tidy up now. Phone only. */
export function StorageCard() {
  const { toast } = useAppData();
  const storage = backend.storage;
  const [use, setUse] = useState<StorageUse | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = () => storage?.usage().then(setUse).catch((e: Error) => logError('storage', `Couldn't read storage use: ${e.message}`));
  // Worked out shortly after Settings opens (it reads everything stored once), so the header can show the total.
  useEffect(() => { const t = setTimeout(() => void load(), 1200); return () => clearTimeout(t); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!storage) return null;
  const run = async (what: string, fn: () => Promise<string>) => {
    setBusy(what);
    try { toast(await fn()); await load(); } catch (e) { toast(`Couldn't ${what}: ${(e as Error).message}`); } finally { setBusy(null); }
  };
  const status = use ? (use.total != null ? `${formatBytes(use.total)} used` : `${formatBytes(use.groups.reduce((n, g) => n + g.bytes, 0))} used`) : undefined;
  return (
    <Fold id="storage" title="Storage" status={status} defaultOpen={false}>
      {!use ? <p className="muted small">Working out what's stored…</p> : (
        <>
          <dl className="about-list">
            {use.groups.filter((g) => g.bytes > 0).map((g) => <FragmentRow key={g.group} label={g.label} bytes={g.bytes} />)}
            {use.total != null && <><dt className="strong">All of the app's data</dt><dd className="strong">{formatBytes(use.total)}</dd></>}
          </dl>
          <p className="muted small">Your music files and songs from streaming services aren't counted: Tunebridge only stores their details.
            {use.tidiedAt ? ` Last tidy-up: ${new Date(use.tidiedAt).toLocaleDateString()}.` : ''}</p>
        </>
      )}
      <div className="actions-row">
        <button className="pill" disabled={!use || !use.caches || busy !== null} onClick={() => void run('clear caches', async () => {
          const r = await storage.clearCaches();
          return r.cleared ? `Cleared ${r.cleared} stored lookups — lyrics and artist info are looked up again when needed` : 'Nothing to clear';
        })}>{busy === 'clear caches' ? 'Clearing…' : `Clear caches${use?.caches ? ` (${formatBytes(use.caches)})` : ''}`}</button>
        <button className="pill" disabled={busy !== null} onClick={() => void run('tidy up', async () => {
          const r = await storage.tidy(true);
          const n = r.lyrics + r.artists + r.covers;
          return n ? `Tidied up: ${r.covers} unused covers, lyrics of ${r.lyrics} songs no longer here, ${r.artists} old artist lookups` : 'Nothing to tidy up';
        })}>{busy === 'tidy up' ? 'Tidying…' : 'Tidy up now'}</button>
      </div>
      <p className="muted small">Clear caches drops lyrics and artist info found online (your lyrics fixes stay). The tidy-up runs by itself once a week: it drops covers, lyrics and artist info for songs that are no longer in Tunebridge.</p>
    </Fold>
  );
}

function FragmentRow({ label, bytes }: { label: string; bytes: number }) {
  return <><dt>{label}</dt><dd>{formatBytes(bytes)}</dd></>;
}

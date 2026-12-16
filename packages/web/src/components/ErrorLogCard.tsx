import { useState, useSyncExternalStore } from 'react';
import { Fold } from './Fold';
import { clearLog, getLog, subscribeLog, type LogEntry } from '../log/errorLog';
import { copyLog, shareLog } from '../log/setup';
import { useAppData } from '../AppData';

const SHOWN = 30;

function when(at: string) {
  const d = new Date(at);
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function Row({ e }: { e: LogEntry }) {
  const [open, setOpen] = useState(false);
  return (
    <li className={`log-row ${e.level}`} onClick={() => e.detail && setOpen((o) => !o)}>
      <div className="log-meta"><span className="log-level">{e.level === 'error' ? 'Error' : e.level === 'warn' ? 'Warning' : 'Info'}</span> · {e.area} · {when(e.at)}</div>
      <div className="log-msg">{e.message}</div>
      {open && e.detail && <pre className="log-detail">{e.detail}</pre>}
    </li>
  );
}

/** Settings › Error log: what went wrong, to share when reporting a problem. */
export function ErrorLogCard() {
  const log = useSyncExternalStore(subscribeLog, getLog);
  const { toast } = useAppData();
  const [busy, setBusy] = useState(false);
  const errors = log.filter((e) => e.level === 'error').length;
  const warnings = log.filter((e) => e.level === 'warn').length;
  const infos = log.length - errors - warnings;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const counts = [plural(errors, 'error'), plural(warnings, 'warning'), ...(infos ? [plural(infos, 'note')] : [])].join(', ');
  const run = (fn: () => Promise<void>, done?: string) => {
    setBusy(true);
    fn().then(() => { if (done) toast(done); }, (e) => toast(`Couldn't export the log: ${(e as Error).message}`)).finally(() => setBusy(false));
  };
  const recent = log.slice(-SHOWN).reverse();
  return (
    <Fold id="error-log" title="Error log" status={log.length ? counts : 'Empty'}>
      <p className="muted small">
        {log.length ? `${counts} (the last 500 are kept).` : 'Nothing has gone wrong so far.'}
        {' '}Share it when reporting a problem. Passwords, keys and e-mail addresses are left out.
      </p>
      <div className="actions-row">
        <button className="pill" disabled={!log.length || busy} onClick={() => run(() => shareLog())}>Share</button>
        <button className="pill" disabled={!log.length || busy} onClick={() => run(() => copyLog(), 'Error log copied')}>Copy</button>
        <button className="pill" disabled={!log.length || busy} onClick={() => { if (window.confirm('Clear the error log?')) { clearLog(); toast('Error log cleared'); } }}>Clear</button>
      </div>
      {recent.length > 0 && (
        <>
          <ul className="log-list">{recent.map((e, i) => <Row key={`${e.at}-${i}`} e={e} />)}</ul>
          {log.length > SHOWN && <p className="muted small">Showing the latest {SHOWN}. Share or Copy includes all {log.length}.</p>}
        </>
      )}
    </Fold>
  );
}

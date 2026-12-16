import { useState, type FormEvent, type ReactNode } from 'react';
import { checkSpotifyClientId, SPOTIFY_REDIRECT_URI } from '@ump/core';
import { ANDROID_CERT_SHA1, ANDROID_PACKAGE } from '../backend';
import { useAppData } from '../AppData';

export const SPOTIFY_DASHBOARD_URL = 'https://developer.spotify.com/dashboard';

/** The SHA-1 the way Spotify's dashboard shows it (pairs with colons). */
export const SPOTIFY_SHA1 = ANDROID_CERT_SHA1.match(/../g)!.join(':');

/** A value to type into the dashboard, with a Copy button. */
function CopyValue({ label, value }: { label: string; value: string }) {
  const { toast } = useAppData();
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); toast(`Copied the ${label.toLowerCase()}`); } catch { toast("Couldn't copy: press and hold the text to copy it"); }
  };
  return (
    <div className="copy-value">
      <span className="small muted">{label}</span>
      <code>{value}</code>
      <button type="button" className="pill small" onClick={() => void copy()}>Copy</button>
    </div>
  );
}

/** One numbered step; a finished one folds away (tap its title to open it again). */
function Step({ n, title, done, children }: { n: number; title: string; done: boolean; children?: ReactNode }) {
  const [opened, setOpened] = useState(false);
  const open = !done || opened;
  return (
    <li className={`setup-step${done ? ' done' : ''}`}>
      <button type="button" className="setup-step-head" onClick={() => done && setOpened((o) => !o)} aria-expanded={open} disabled={!done}>
        <span className="setup-step-n" aria-hidden>{done ? '✓' : n}</span>
        <b>{title}</b>
        {done && <span className="sr-only"> (done)</span>}
        {done && <span className="setup-step-more small muted">{open ? 'Hide' : 'Show'}</span>}
      </button>
      {children && open && <div className="setup-step-body">{children}</div>}
    </li>
  );
}

/**
 * Settings › Spotify before sign-in: numbered steps (open the dashboard, create the app, paste the Client ID, sign in).
 * Steps tick off as the Client ID is saved and the sign-in succeeds.
 */
export function SpotifySetupSteps({ savedId, busy, onSave, onSignIn }: {
  savedId: string | null;
  busy: boolean;
  onSave: (id: string) => Promise<boolean>;
  onSignIn: () => void;
}) {
  const [id, setId] = useState('');
  const check = checkSpotifyClientId(id);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (check.ok && await onSave(check.clean)) setId('');
  };
  const hasId = Boolean(savedId);
  return (
    <ol className="setup-steps">
      <Step n={1} title="Open the Spotify dashboard" done={hasId}>
        <p className="small muted">Log in with your Spotify account and accept the Developer Terms if asked.</p>
        <a className="pill" href={SPOTIFY_DASHBOARD_URL} target="_blank" rel="noreferrer" data-external-browser>Open the dashboard ↗</a>
      </Step>
      <Step n={2} title="Create an app" done={hasId}>
        <p className="small muted">
          Tap <b>Create app</b>: name it <b>Tunebridge</b>, add this <b>Redirect URI</b>, tick <b>Web API</b> and <b>Android</b>, agree and <b>Save</b>.
        </p>
        <CopyValue label="Redirect URI" value={SPOTIFY_REDIRECT_URI} />
        <p className="small muted">Then open the app's <b>Settings</b> › <b>Edit</b> › <b>Android packages</b>, add these two and <b>Save</b>:</p>
        <CopyValue label="Package name" value={ANDROID_PACKAGE} />
        <CopyValue label="SHA1 fingerprint" value={SPOTIFY_SHA1} />
      </Step>
      <Step n={3} title="Paste the Client ID" done={hasId}>
        <p className="small muted">
          In the app's <b>Settings</b>, copy the code under <b>Client ID</b> (not the Client secret below it: they look alike).
        </p>
        <form onSubmit={(e) => void save(e)}>
          <label>Client ID
            <input autoCapitalize="off" autoCorrect="off" spellCheck={false} inputMode="text"
              placeholder={savedId ? `${savedId.slice(0, 6)}… (saved — paste a new one to replace)` : '32 letters and numbers'}
              value={id} onChange={(e) => setId(e.target.value)} aria-invalid={Boolean(check.problem)} />
          </label>
          {check.problem && <p className="small field-problem" role="alert">{check.problem}</p>}
          {check.ok && <p className="small field-ok">Looks right{check.clean !== id.trim() ? ' (extra spaces or text left out)' : ''}.</p>}
          <div className="actions-row"><button className="pill" type="submit" disabled={busy || !check.ok}>Save client ID</button></div>
        </form>
      </Step>
      <Step n={4} title="Sign in to Spotify" done={false}>
        <p className="small muted">
          While your Spotify app is new, only accounts added in its <b>User Management</b> can sign in (up to 25; you, the owner,
          are already in). To add someone: <b>User Management</b> › their name and the <b>email address of their Spotify account</b> › <b>Add user</b>.
        </p>
        <div className="actions-row">
          <button className="pill accent" disabled={busy || !hasId} onClick={onSignIn}>Sign in to Spotify</button>
        </div>
        {!hasId && <p className="small muted">Save your Client ID first.</p>}
      </Step>
    </ol>
  );
}

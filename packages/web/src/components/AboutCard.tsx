import { useEffect, useState } from 'react';
import { Fold } from './Fold';
import { nativeDiagnostics } from '../backend/native';
import { YT_BACKGROUND } from '../backend/features';
import { reopenSetup } from '../setup/firstRun';
import { autoUpdateOn, checkForUpdate, installUpdate, setAutoUpdate, updatesSupported, useUpdateState } from '../update/updates';
import { nativeUpdates } from '../backend/native';

/** "2.0.07 (build 164)" → { version, build }. */
export function splitAppVersion(app: string): { version: string; build: string | null } {
  const m = /^(.*?)\s*\(build\s+(\d+)\)\s*$/.exec(app.trim());
  return m ? { version: m[1], build: m[2] } : { version: app.trim(), build: null };
}

export function editionName(personal: boolean): string {
  return personal ? 'Tunebridge 2 · personal edition' : 'Tunebridge';
}

/** Settings › About Tunebridge: the app's version and edition. */
export function AboutCard() {
  const [app, setApp] = useState<string | null>(null);
  useEffect(() => { nativeDiagnostics?.info().then((i) => setApp(i.app)).catch(() => {}); }, []);
  const v = app ? splitAppVersion(app) : null;
  const status = v ? `Version ${v.version}` : nativeDiagnostics ? undefined : 'Computer version';
  return (
    <Fold id="about" title="About Tunebridge" status={status} defaultOpen={false}>
      <div className="about-head">
        <img src="./icon.svg" alt="" width={56} height={56} className="about-icon" />
        <div>
          <div className="strong">{editionName(YT_BACKGROUND)}</div>
          <div className="muted small">Bridging all your music</div>
        </div>
      </div>
      <dl className="about-list">
        <dt>Version</dt><dd>{v ? v.version : nativeDiagnostics ? '…' : 'Computer (web) version'}</dd>
        {v?.build && <><dt>Build</dt><dd>{v.build}</dd></>}
        <dt>Edition</dt><dd>{YT_BACKGROUND ? 'Personal (2.x): YouTube keeps playing in the background' : 'Standard (1.x)'}</dd>
      </dl>
      {updatesSupported && <UpdatesSection />}
      <div className="actions-row"><button className="pill outline" onClick={reopenSetup}>Run the setup assistant</button></div>
    </Fold>
  );
}

/** Check for updates, the offer with Update, download progress, and the automatic-check switch. */
function UpdatesSection() {
  const st = useUpdateState();
  const [auto, setAuto] = useState(autoUpdateOn());
  const busy = st.kind === 'checking' || st.kind === 'downloading';
  const offer = 'offer' in st ? st.offer : undefined;
  return (
    <div className="about-updates">
      <div className="strong">Updates</div>
      {st.kind === 'current' && <p className="muted small">You have the newest version.</p>}
      {st.kind === 'checking' && <p className="muted small">Checking…</p>}
      {offer && st.kind !== 'error' && <p className="small"><span className="strong">Version {offer.version}</span> is available
        {offer.size ? ` (${(offer.size / 1048576).toFixed(1)} MB)` : ''}.</p>}
      {st.kind === 'downloading' && <p className="muted small">Downloading{st.pct === null ? '…' : ` ${st.pct} %`}</p>}
      {st.kind === 'installing' && <p className="muted small">Android's installer is open: tap <span className="strong">Update</span> there. Tunebridge restarts with the new version and keeps your music and settings.</p>}
      {st.kind === 'needsPermission' && <p className="small">Turn on <span className="strong">Allow from this source</span> for Tunebridge in the screen that opened, come back, then tap Update again.</p>}
      {st.kind === 'error' && <p className="notice error small">{st.message}</p>}
      <div className="actions-row">
        {offer && st.kind !== 'downloading' && <button className="pill accent" onClick={() => void installUpdate(offer)}>
          {st.kind === 'installing' ? 'Open the installer again' : `Update to ${offer.version}`}</button>}
        <button className={offer ? "pill outline" : "pill accent"} disabled={busy || !nativeUpdates} onClick={() => void checkForUpdate()}>{st.kind === "checking" ? "Checking…" : "Check for updates"}</button>
      </div>
      <label className="toggle">
        <input type="checkbox" checked={auto} onChange={(e) => { setAutoUpdate(e.target.checked); setAuto(e.target.checked); }} />
        {' '}Check once a day by itself
      </label>
      {offer?.notes && st.kind === 'available' && <details className="small"><summary>What's new</summary><pre className="about-notes">{offer.notes}</pre></details>}
    </div>
  );
}

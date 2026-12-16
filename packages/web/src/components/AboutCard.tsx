import { useEffect, useState } from 'react';
import { Fold } from './Fold';
import { nativeDiagnostics } from '../backend/native';
import { YT_BACKGROUND } from '../backend/features';
import { reopenSetup } from '../setup/firstRun';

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
      <div className="actions-row"><button className="pill" onClick={reopenSetup}>Run the setup assistant</button></div>
    </Fold>
  );
}

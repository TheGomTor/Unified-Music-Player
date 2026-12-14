import { useEffect, useState } from 'react';
import { spotifyTrackUri } from '@ump/core';
import type { SpotifySource } from '../backend/types';
import { isSpotifyInAppOn, setSpotifyInApp, sharedSpotifyDriver, subscribeSpotifyInApp, testSpotifyInApp, type InAppTestStep } from './webPlayer';

const TESTED_KEY = 'ump.spotifyInAppTested.v1';

export function useSpotifyInApp() {
  const [on, setOn] = useState(isSpotifyInAppOn);
  useEffect(() => subscribeSpotifyInApp(() => setOn(isSpotifyInAppOn())), []);
  return on;
}

/** Settings › Spotify: test, then switch on, playing Spotify inside Tunebridge with the Web Playback SDK. */
export function SpotifyInAppSection({ sp }: { sp: SpotifySource }) {
  const on = useSpotifyInApp();
  const [tested, setTested] = useState(() => localStorage.getItem(TESTED_KEY) === '1');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; steps: InAppTestStep[] } | null>(null);

  const run = async () => {
    setBusy(true);
    setResult(null);
    try {
      const tokens = () => sp.playbackToken();
      const r = await testSpotifyInApp(sharedSpotifyDriver(tokens), tokens, async () => {
        const page = await sp.searchSongs('Daft Punk Get Lucky');
        return page.items[0] ? spotifyTrackUri(page.items[0]) : null;
      });
      setResult(r);
      if (r.ok) { localStorage.setItem(TESTED_KEY, '1'); setTested(true); }
    } finally { setBusy(false); }
  };

  return (
    <div className="inapp">
      <h3>Play inside Tunebridge (test)</h3>
      <p className="muted small">
        Plays Spotify songs with Spotify's own web player inside Tunebridge, so the Spotify app isn't needed. Needs Spotify Premium.
        Spotify made this player for web browsers, so it may not work inside an app on every phone: test it first. The test plays a few
        seconds of a song.
      </p>
      <div className="actions-row"><button className="pill" disabled={busy} onClick={() => void run()}>{busy ? 'Testing…' : 'Test in-app playback'}</button></div>
      {result && (
        <ul className="inapp-steps">
          {result.steps.map((s) => <li key={s.label} className={s.ok ? 'ok' : 'bad'}>{s.ok ? '✓' : '✗'} {s.label}{s.detail ? <span className="muted"> — {s.detail}</span> : null}</li>)}
        </ul>
      )}
      {result && !result.ok && <p className="muted small">It didn't work on this phone, so Spotify songs keep playing in the Spotify app. The result is in Settings › Error log.</p>}
      {(tested || on) && (
        <label className="toggle"><input type="checkbox" checked={on} onChange={(e) => setSpotifyInApp(e.target.checked)} /> Play Spotify songs inside Tunebridge</label>
      )}
      {on && <p className="muted small">The Spotify app isn't used for playing. Turn this off to go back to playing in the Spotify app.</p>}
    </div>
  );
}

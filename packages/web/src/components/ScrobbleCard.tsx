import { useEffect, useState, type FormEvent } from 'react';
import { Fold } from './Fold';
import { backend } from '../backend';
import type { ScrobbleStatus } from '../backend/types';
import { useAppData } from '../AppData';
import { GuideLink } from './SettingsView';
import { href } from '../ui/router';
import { plural } from '../pages/shared';
import { logError } from '../log/errorLog';

function useScrobbleStatus() {
  const sc = backend.scrobble;
  const [st, setSt] = useState<ScrobbleStatus | null>(null);
  useEffect(() => {
    if (!sc) return;
    const load = () => { void sc.status().then(setSt); };
    load();
    return sc.subscribe(load);
  }, [sc]);
  return st;
}

/** Settings › Scrobbling: Last.fm (own API account, sign-in in the browser) and ListenBrainz (user token). */
export function ScrobbleCard() {
  const sc = backend.scrobble;
  const { toast } = useAppData();
  const st = useScrobbleStatus();
  const [key, setKey] = useState('');
  const [secret, setSecret] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState<'' | 'lastfm' | 'lb' | 'send'>('');
  const [msg, setMsg] = useState<{ lastfm?: { ok: boolean; message: string }; lb?: { ok: boolean; message: string } }>({});

  // Coming back from the Last.fm page: finish signing in by itself.
  const waiting = st?.lastfm.waiting ?? false;
  useEffect(() => {
    if (!sc || !waiting) return;
    const check = () => {
      if (document.visibilityState !== 'visible') return;
      void sc.finishLastfm(true).then((r) => { if (r.ok) { setMsg((m) => ({ ...m, lastfm: r })); toast(r.message); } });
    };
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, [sc, waiting, toast]);

  if (!sc || !st) return null;

  const startLastfm = async (e: FormEvent) => {
    e.preventDefault();
    setBusy('lastfm');
    try {
      const r = await sc.startLastfm(key, secret);
      setMsg((m) => ({ ...m, lastfm: r }));
      if (r.ok && r.url) { setKey(''); setSecret(''); window.open(r.url, '_blank', 'noopener'); }
      else if (!r.ok) logError('scrobble', `Last.fm sign-in: ${r.message}`);
    } finally { setBusy(''); }
  };
  const finishLastfm = async () => {
    setBusy('lastfm');
    try { const r = await sc.finishLastfm(); setMsg((m) => ({ ...m, lastfm: r })); if (r.ok) toast(r.message); } finally { setBusy(''); }
  };
  const saveLb = async (e: FormEvent) => {
    e.preventDefault();
    setBusy('lb');
    try {
      const r = await sc.saveListenBrainz(token);
      setMsg((m) => ({ ...m, lb: r }));
      if (r.ok) { setToken(''); toast(r.message); } else logError('scrobble', `ListenBrainz sign-in: ${r.message}`);
    } finally { setBusy(''); }
  };

  return (
    <Fold id="service-scrobble" title="Scrobbling" status={[st.lastfm.user && `Last.fm: ${st.lastfm.user}`, st.listenbrainz.user && `ListenBrainz: ${st.listenbrainz.user}`].filter(Boolean).join(' · ') || 'Not set up'} defaultOpen={Boolean(st.lastfm.user || st.listenbrainz.user)}>
      <p className="muted small">Send the songs you play to Last.fm and/or ListenBrainz. A song counts once you've heard half of it or 4 minutes, like your play counts. Plays made offline wait on the phone and are sent later.</p>

      <h3>Last.fm</h3>
      {st.lastfm.user ? (
        <div className="actions-row">
          <span className="grow">Signed in as <strong>{st.lastfm.user}</strong></span>
          <button className="pill danger" onClick={() => { if (window.confirm('Sign out of Last.fm? Your API key and shared secret are forgotten too.')) void sc.signOutLastfm(); }}>Sign out</button>
        </div>
      ) : st.lastfm.waiting ? (
        <>
          <p className="small">Tap <strong>Yes, allow access</strong> on the Last.fm page that opened, then come back here.</p>
          <div className="actions-row">
            <button className="pill accent" onClick={finishLastfm} disabled={busy === 'lastfm'}>{busy === 'lastfm' ? 'Checking…' : "I've allowed it"}</button>
            <button className="pill" onClick={() => { void sc.cancelLastfm(); setMsg((m) => ({ ...m, lastfm: undefined })); }}>Start again</button>
          </div>
        </>
      ) : (
        <form onSubmit={startLastfm}>
          <p className="muted small">Needs a free Last.fm API account of your own (about 3 minutes). The key and secret are kept in the phone's encrypted keystore.</p>
          <GuideLink id="lastfm" />
          <label>API key<input autoCapitalize="off" autoCorrect="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} placeholder="32 letters and numbers" required /></label>
          <label>Shared secret<input type="password" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="32 letters and numbers" required /></label>
          <div className="actions-row"><button className="pill accent" type="submit" disabled={busy === 'lastfm'}>{busy === 'lastfm' ? 'Checking…' : 'Sign in with Last.fm'}</button></div>
        </form>
      )}
      {msg.lastfm && !msg.lastfm.ok && msg.lastfm.message && <div className="notice error">{msg.lastfm.message}</div>}

      <h3>ListenBrainz</h3>
      {st.listenbrainz.user ? (
        <div className="actions-row">
          <span className="grow">Signed in as <strong>{st.listenbrainz.user}</strong></span>
          <button className="pill danger" onClick={() => { if (window.confirm('Sign out of ListenBrainz?')) void sc.signOutListenBrainz(); }}>Sign out</button>
        </div>
      ) : (
        <form onSubmit={saveLb}>
          <p className="muted small">Sign in at listenbrainz.org, open <strong>Settings</strong> and copy your <strong>User token</strong>. It's kept in the phone's encrypted keystore.</p>
          <label>User token<input type="password" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={token} onChange={(e) => setToken(e.target.value)} required /></label>
          <div className="actions-row"><button className="pill accent" type="submit" disabled={busy === 'lb'}>{busy === 'lb' ? 'Checking…' : 'Save token'}</button></div>
        </form>
      )}
      {msg.lb && !msg.lb.ok && <div className="notice error">{msg.lb.message}</div>}

      {(st.lastfm.user || st.listenbrainz.user) && <>
        <label className="toggle"><input type="checkbox" checked={st.includeSpotify} onChange={(e) => void sc.setIncludeSpotify(e.target.checked)} /> Scrobble Spotify songs</label>
        <p className="muted small">Turn this off if you connected Spotify to Last.fm in Spotify's own settings, so Spotify songs aren't counted twice.</p>
        <p className="muted small">
          {st.queued ? `${plural(st.queued, 'play')} waiting to be sent.` : 'All plays sent.'}
          {st.lastSent && ` Last sent ${new Date(st.lastSent).toLocaleString()}.`}
        </p>
        {st.lastError && st.queued > 0 && <div className="notice error">{st.lastError}</div>}
        {st.queued > 0 && <div className="actions-row"><button className="pill" disabled={busy === 'send'} onClick={async () => { setBusy('send'); try { await sc.flush(); } finally { setBusy(''); } }}>{busy === 'send' ? 'Sending…' : 'Send now'}</button></div>}
      </>}
      <div className="actions-row"><a className="pill" href={href.stats()}>Your listening stats</a></div>
    </Fold>
  );
}

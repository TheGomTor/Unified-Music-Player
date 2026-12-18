import { useEffect, useState, type FormEvent } from 'react';
import { Fold } from './Fold';
import { backend } from '../backend';
import type { ScrobbleStatus } from '../backend/types';
import { useAppData } from '../AppData';
import { GuideLink } from './SettingsView';
import { href } from '../ui/router';
import { plural } from '../pages/shared';
import { logError } from '../log/errorLog';
import { ErrorNotice } from './ErrorNotice';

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

/** Settings › Scrobbling: ListenBrainz (user token), Libre.fm (browser sign-in, no key) and Last.fm (own API key, needs Pro). */
export function ScrobbleCard() {
  const sc = backend.scrobble;
  const { toast } = useAppData();
  const st = useScrobbleStatus();
  const [key, setKey] = useState('');
  const [secret, setSecret] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState<'' | 'lastfm' | 'lb' | 'libre' | 'send'>('');
  const [msg, setMsg] = useState<{ lastfm?: { ok: boolean; message: string }; lb?: { ok: boolean; message: string }; libre?: { ok: boolean; message: string } }>({});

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
  const waitingLibre = st?.librefm.waiting ?? false;
  useEffect(() => {
    if (!sc || !waitingLibre) return;
    const check = () => {
      if (document.visibilityState !== 'visible') return;
      void sc.finishLibrefm(true).then((r) => { if (r.ok) { setMsg((m) => ({ ...m, libre: r })); toast(r.message); } });
    };
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, [sc, waitingLibre, toast]);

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

  const startLibre = async () => {
    setBusy('libre');
    try {
      const r = await sc.startLibrefm();
      setMsg((m) => ({ ...m, libre: r }));
      if (r.ok && r.url) window.open(r.url, '_blank', 'noopener');
      else if (!r.ok) logError('scrobble', `Libre.fm sign-in: ${r.message}`);
    } finally { setBusy(''); }
  };
  const finishLibre = async () => {
    setBusy('libre');
    try { const r = await sc.finishLibrefm(); setMsg((m) => ({ ...m, libre: r })); if (r.ok) toast(r.message); } finally { setBusy(''); }
  };
  const anyone = Boolean(st.lastfm.user || st.listenbrainz.user || st.librefm.user);

  return (
    <Fold id="service-scrobble" title="Scrobbling" status={[st.listenbrainz.user && `ListenBrainz: ${st.listenbrainz.user}`, st.librefm.user && `Libre.fm: ${st.librefm.user}`, st.lastfm.user && `Last.fm: ${st.lastfm.user}`].filter(Boolean).join(' · ') || 'Not set up'} defaultOpen={anyone}>
      <p className="muted small">Send the songs you play to ListenBrainz, Libre.fm and/or Last.fm. A song counts once you've heard half of it or 4 minutes, like your play counts. Plays made offline wait on the phone and are sent later.</p>
      <GuideLink id="lastfm" />

      <h3>ListenBrainz <span className="badge">Free</span></h3>
      {st.listenbrainz.user ? (
        <div className="actions-row">
          <span className="grow">Signed in as <strong>{st.listenbrainz.user}</strong></span>
          <button className="pill danger" onClick={() => { if (window.confirm('Sign out of ListenBrainz?')) void sc.signOutListenBrainz(); }}>Sign out</button>
        </div>
      ) : (
        <form onSubmit={saveLb}>
          <p className="muted small">Free and open, run by the non-profit MetaBrainz. Recommended.</p>
          <ol className="small steps-list">
            <li><a href="https://listenbrainz.org/login/" target="_blank" rel="noreferrer" data-external-browser>Open listenbrainz.org ↗</a> and sign in, or create a free MetaBrainz account.</li>
            <li>Open <strong>Settings</strong> (your name at the top › Settings) and copy your <strong>User token</strong>.</li>
            <li>Paste it here and tap <strong>Save token</strong>. It's kept in the phone's encrypted keystore.</li>
          </ol>
          <label>User token<input type="password" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={token} onChange={(e) => setToken(e.target.value)} required /></label>
          <div className="actions-row"><button className="pill accent" type="submit" disabled={busy === 'lb'}>{busy === 'lb' ? 'Checking…' : 'Save token'}</button></div>
        </form>
      )}
      {msg.lb && !msg.lb.ok && <ErrorNotice message={msg.lb.message} />}

      <h3>Libre.fm <span className="badge">Free</span></h3>
      {st.librefm.user ? (
        <div className="actions-row">
          <span className="grow">Signed in as <strong>{st.librefm.user}</strong></span>
          <button className="pill danger" onClick={() => { if (window.confirm('Sign out of Libre.fm?')) void sc.signOutLibrefm(); }}>Sign out</button>
        </div>
      ) : st.librefm.waiting ? (
        <>
          <p className="small">Allow Tunebridge on the Libre.fm page that opened, then come back here.</p>
          <ol className="small steps-list">
            <li>On the Libre.fm page, log in if it asks, then tap the button that allows Tunebridge (e.g. <strong>Yes, allow access</strong>).</li>
            <li>Come back here and tap <strong>I've allowed it</strong>.</li>
            <li>No "allow" page after logging in? Tap <strong>Start again</strong>, then <strong>Sign in with Libre.fm</strong> once more while logged in.</li>
          </ol>
          <div className="actions-row">
            <button className="pill accent" onClick={finishLibre} disabled={busy === 'libre'}>{busy === 'libre' ? 'Checking…' : "I've allowed it"}</button>
            <button className="pill" onClick={() => { void sc.cancelLibrefm(); setMsg((m) => ({ ...m, libre: undefined })); }}>Start again</button>
          </div>
        </>
      ) : (
        <>
          <p className="muted small">A free, open-source site that works like Last.fm. Nothing to copy: you allow Tunebridge on Libre.fm's own page.</p>
          <ol className="small steps-list">
            <li><a href="https://libre.fm/register.php" target="_blank" rel="noreferrer" data-external-browser>Open libre.fm ↗</a> and sign up (or log in). If Libre.fm e-mails you a confirmation link, tap it first.</li>
            <li>Stay logged in there, then tap <strong>Sign in with Libre.fm</strong> below. A Libre.fm page opens.</li>
            <li>Tap the button that allows Tunebridge, then come back here. It finishes by itself, or tap <strong>I've allowed it</strong>.</li>
          </ol>
          <div className="actions-row"><button className="pill accent" onClick={startLibre} disabled={busy === 'libre'}>{busy === 'libre' ? 'Opening…' : 'Sign in with Libre.fm'}</button></div>
        </>
      )}
      {msg.libre && !msg.libre.ok && msg.libre.message && <ErrorNotice message={msg.libre.message} />}

      <h3>Last.fm <span className="badge">Needs Last.fm Pro</span></h3>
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
          <p className="muted small">Since December 2026, Last.fm API keys only work while the account that made them has Last.fm Pro (paid). With Pro: make an API account of your own (about 3 minutes). The key and secret are kept in the phone's encrypted keystore.</p>
          <label>API key<input autoCapitalize="off" autoCorrect="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} placeholder="32 letters and numbers" required /></label>
          <label>Shared secret<input type="password" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="32 letters and numbers" required /></label>
          <div className="actions-row"><button className="pill accent" type="submit" disabled={busy === 'lastfm'}>{busy === 'lastfm' ? 'Checking…' : 'Sign in with Last.fm'}</button></div>
        </form>
      )}
      {msg.lastfm && !msg.lastfm.ok && msg.lastfm.message && <ErrorNotice message={msg.lastfm.message} />}

      {anyone && <>
        <label className="toggle"><input type="checkbox" checked={st.includeSpotify} onChange={(e) => void sc.setIncludeSpotify(e.target.checked)} /> Scrobble Spotify songs</label>
        <p className="muted small">Turn this off if you connected Spotify to Last.fm or ListenBrainz in their own settings, so Spotify songs aren't counted twice.</p>
        <p className="muted small">
          {st.queued ? `${plural(st.queued, 'play')} waiting to be sent.` : 'All plays sent.'}
          {st.lastSent && ` Last sent ${new Date(st.lastSent).toLocaleString()}.`}
        </p>
        {st.lastError && st.queued > 0 && <ErrorNotice message={st.lastError} />}
        {st.queued > 0 && <div className="actions-row"><button className="pill" disabled={busy === 'send'} onClick={async () => { setBusy('send'); try { await sc.flush(); } finally { setBusy(''); } }}>{busy === 'send' ? 'Sending…' : 'Send now'}</button></div>}
      </>}
      <div className="actions-row"><a className="pill" href={href.stats()}>Your listening stats</a></div>
    </Fold>
  );
}

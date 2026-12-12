import { useEffect, useState, type FormEvent } from 'react';
import { backend, type SubsonicSettings } from '../backend';
import { nativePlayback } from '../backend/native';
import { useAppData } from '../AppData';
import { usePlayer, usePlayerState } from '../player/PlayerContext';
import { PageHead } from '../pages/shared';
import { Icon } from '../ui/icons';
import { setKeepScreenOnEnabled, useKeepScreenOnSetting } from '../player/keepScreen';

export function SettingsView() {
  const { providers, startRefresh, refresh, toast } = useAppData();
  const player = usePlayer();
  const { history } = usePlayerState();
  return (
    <div className="page settings">
      <PageHead back="#/" title="Settings" />

      <div className="card">
        <h2>Sources</h2>
        {providers.map((p) => (
          <div key={p.id} className="source-line">
            <span className={`dot ${p.available ? 'ok' : 'bad'}`} />
            <Icon name={p.kind === 'local' ? 'phone' : 'cloud'} size={20} />
            <div className="grow"><div className="strong">{p.displayName}</div><div className="muted small">{p.status ?? (p.available ? 'Available' : 'Unavailable')}</div></div>
          </div>
        ))}
        <button className="pill" onClick={startRefresh} disabled={refresh?.running}><Icon name="refresh" size={16} className={refresh?.running ? 'spin' : ''} /> {refresh?.running ? 'Refreshing…' : 'Rescan all sources'}</button>
      </div>

      {nativePlayback && <BackgroundCard />}

      <ArtCard />

      {backend.youtube && <YouTubeKeyForm />}

      {backend.settings ? <SubsonicForm onSaved={() => { toast('Subsonic connected — syncing library…'); startRefresh(); }} /> : (
        <div className="card">
          <h2>Subsonic / Navidrome</h2>
          <p className="muted">In the desktop version, streaming sources are configured on the server in <code>.env</code> (<code>SUBSONIC_URL</code>, <code>SUBSONIC_USER</code>, <code>SUBSONIC_PASSWORD</code>), so credentials never reach the browser. See CLAUDE.md.</p>
        </div>
      )}

      <ScreenCard />

      <div className="card">
        <h2>Listening history</h2>
        <p className="muted small">Recently played songs shown on Home ({history.length}). Kept only on this device.</p>
        <div className="actions-row"><button className="pill" disabled={!history.length} onClick={() => { player.clearHistory(); toast('Listening history cleared'); }}>Clear history</button></div>
      </div>
    </div>
  );
}

/** Keep the screen on while a YouTube song plays (YouTube only plays while visible). */
function ScreenCard() {
  const on = useKeepScreenOnSetting();
  return (
    <div className="card">
      <h2>YouTube playback</h2>
      <p className="muted small">YouTube songs only play while the video is on screen (in Now Playing or the small floating box above the player), so they pause when the phone locks. Minimising the app while one plays shows it in a small floating window instead. With this on, the phone won't lock itself while a YouTube song plays, and the screen dims after 30 seconds without a touch (tap to brighten). The power button still locks it.</p>
      <label className="toggle"><input type="checkbox" checked={on} onChange={(e) => setKeepScreenOnEnabled(e.target.checked)} /> Keep screen on for YouTube</label>
    </div>
  );
}

/** Keep playing with the screen off: battery exemption status and shortcuts (Android only). */
function BackgroundCard() {
  const [unrestricted, setUnrestricted] = useState<boolean | null>(null);
  const check = () => { nativePlayback?.batteryStatus().then((b) => setUnrestricted(b.unrestricted), () => {}); };
  useEffect(() => {
    check();
    // Coming back from Android's settings: re-check.
    const onVis = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', onVis);
    document.addEventListener('umpvisible', onVis);
    return () => { document.removeEventListener('visibilitychange', onVis); document.removeEventListener('umpvisible', onVis); };
  }, []);
  return (
    <div className="card">
      <h2>Background playback</h2>
      <p className="muted small">
        Songs from your phone, your server and the demo stream keep playing when the app is minimised or the phone is locked.
        Battery saving: {unrestricted === null ? '…' : unrestricted ? <strong>unrestricted ✓</strong> : <strong>restricted — the phone may stop playback</strong>}.
      </p>
      <p className="muted small">
        On Xiaomi, Redmi and POCO phones also open <em>App settings › Battery saver</em>, choose <em>No restrictions</em>, and turn on <em>Autostart</em>.
        YouTube songs can't play with the screen off (YouTube's rule); open them in YouTube Music for that.
      </p>
      <div className="actions-row">
        {unrestricted === false && <button className="pill accent" onClick={() => { void nativePlayback!.requestUnrestrictedBattery(); }}>Allow background playback</button>}
        <button className="pill" onClick={() => { void nativePlayback!.openAppSettings(); }}>App settings</button>
      </div>
    </div>
  );
}

type ArtState = Awaited<ReturnType<typeof backend.artwork.status>>;

/** Downloaded covers for songs without artwork. */
function ArtCard() {
  const { reloadLibrary, libraryVersion } = useAppData();
  const [st, setSt] = useState<ArtState | null>(null);
  const load = () => backend.artwork.status().then(setSt).catch(() => {});
  useEffect(() => { load(); }, [libraryVersion]);
  // While a search runs, follow it and refresh the library when it ends so new covers appear.
  useEffect(() => {
    if (!st?.running) return;
    const timer = setInterval(() => backend.artwork.status().then((n) => {
      setSt(n);
      if (!n.running) reloadLibrary().catch(() => {});
    }).catch(() => {}), 1500);
    return () => clearInterval(timer);
  }, [st?.running, reloadLibrary]);

  const set = async (o: { enabled?: boolean; wifiOnly?: boolean }) => { await backend.artwork.setOptions?.(o); await load(); };
  const now = async () => { await backend.artwork.fetchNow(); setTimeout(load, 300); };
  if (!st) return null;
  const summary = st.running ? 'Looking for covers…'
    : `${st.found} ${st.found === 1 ? 'song has' : 'songs have'} a downloaded cover · ${st.missing} still without`;
  return (
    <div className="card">
      <h2>Album art</h2>
      <p className="muted small">After each scan, songs without a cover get one from MusicBrainz and the Cover Art Archive (free, open music databases). Covers are kept in the app; your music files aren't changed.</p>
      {backend.artwork.setOptions ? (
        <>
          <label className="toggle"><input type="checkbox" checked={st.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> Download missing covers</label>
          <label className="toggle"><input type="checkbox" checked={st.wifiOnly ?? false} disabled={!st.enabled} onChange={(e) => set({ wifiOnly: e.target.checked })} /> Only on Wi-Fi</label>
        </>
      ) : !st.enabled && <p className="muted small">Turned off on the server (<code>FETCH_ARTWORK=false</code> in <code>.env</code>).</p>}
      <p className="small">{summary}</p>
      {st.lastError && !st.running && <p className="muted small">Last attempt: {st.lastError}. It tries again after the next scan.</p>}
      <div className="actions-row">
        <button className="pill" onClick={now} disabled={st.running || st.missing === 0}><Icon name="refresh" size={16} className={st.running ? 'spin' : ''} /> Look now</button>
      </div>
    </div>
  );
}

function SubsonicForm({ onSaved }: { onSaved: () => void }) {
  const { toast } = useAppData();
  const [current, setCurrent] = useState<SubsonicSettings | null | undefined>(undefined);
  const [url, setUrl] = useState('');
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [transcode, setTranscode] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  const load = () => backend.settings!.getSubsonic().then((s) => {
    setCurrent(s);
    if (s) { setUrl(s.url); setUser(s.user); setTranscode(s.transcodeFormat); }
  });
  useEffect(() => { load(); }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setResult(null);
    try {
      const r = await backend.settings!.saveSubsonic({ url, user, password: password || undefined, transcodeFormat: transcode });
      setResult(r);
      if (r.ok) { setPassword(''); await load(); onSaved(); }
    } finally { setBusy(false); }
  };

  const remove = async () => {
    if (!window.confirm('Disconnect Subsonic? Its songs are removed from the library; playlists keep them as unavailable.')) return;
    await backend.settings!.removeSubsonic();
    setUrl(''); setUser(''); setPassword(''); setTranscode(''); setResult(null);
    await load();
    toast('Subsonic disconnected');
  };

  return (
    <form className="card" onSubmit={submit}>
      <h2>Subsonic / Navidrome</h2>
      <p className="muted small">Stream from your own server. The password is stored in Android's encrypted keystore and is never sent over the network (Subsonic token authentication).</p>
      <label>Server address<input type="url" inputMode="url" autoCapitalize="off" autoCorrect="off" placeholder="https://music.example.com" value={url} onChange={(e) => setUrl(e.target.value)} required /></label>
      <label>Username<input autoCapitalize="off" autoCorrect="off" autoComplete="username" value={user} onChange={(e) => setUser(e.target.value)} required /></label>
      <label>Password<input type="password" autoComplete="current-password" placeholder={current?.hasPassword ? '•••••••• (saved — leave empty to keep)' : ''} value={password} onChange={(e) => setPassword(e.target.value)} required={!current?.hasPassword} /></label>
      <label>Transcoding
        <select value={transcode} onChange={(e) => setTranscode(e.target.value)}>
          <option value="">Off (original files)</option>
          <option value="mp3">MP3 — for formats the phone can't play (ALAC, WMA…)</option>
          <option value="opus">Opus — saves mobile data</option>
        </select>
      </label>
      {result && <div className={`notice ${result.ok ? 'ok' : 'error'}`}>{result.message}</div>}
      <div className="actions-row">
        <button className="pill accent" type="submit" disabled={busy}>{busy ? 'Testing connection…' : current ? 'Save & test' : 'Connect'}</button>
        {current && <button className="pill danger" type="button" onClick={remove} disabled={busy}>Disconnect</button>}
      </div>
    </form>
  );
}

function YouTubeKeyForm() {
  const { toast } = useAppData();
  const yt = backend.youtube!;
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  useEffect(() => { yt.hasKey().then(setHasKey); }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setResult(null);
    try {
      const r = await yt.saveKey(key);
      setResult(r);
      if (r.ok) { setKey(''); setHasKey(true); }
    } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!window.confirm('Remove the YouTube API key from this phone?')) return;
    await yt.removeKey();
    setHasKey(false); setResult(null);
    toast('YouTube API key removed');
  };

  return (
    <form className="card" onSubmit={submit}>
      <h2>YouTube Music</h2>
      <p className="muted small">Search uses your own free YouTube Data API key (about 100 searches a day). It's stored in Android's encrypted keystore. Search on the <a href="#/youtube">YouTube Music</a> page, then play YouTube songs on their own or mixed with your music. They play in YouTube's own player on the Now Playing screen and are skipped while the app is in the background — that's YouTube's rule for apps like this.</p>
      <label>API key<input autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder={hasKey ? '•••••••• (saved — paste a new one to replace)' : 'AIza…'} value={key} onChange={(e) => setKey(e.target.value)} required /></label>
      {result && <div className={`notice ${result.ok ? 'ok' : 'error'}`}>{result.message}</div>}
      <div className="actions-row">
        <button className="pill accent" type="submit" disabled={busy}>{busy ? 'Testing key…' : hasKey ? 'Replace & test' : 'Save & test'}</button>
        {hasKey && <button className="pill danger" type="button" onClick={remove} disabled={busy}>Remove key</button>}
      </div>
    </form>
  );
}

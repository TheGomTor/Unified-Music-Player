import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Fold, setAllFolds, useAllFoldsOpen } from './Fold';
import { ErrorLogCard } from './ErrorLogCard';
import { AboutCard } from './AboutCard';
import { StorageCard } from './StorageCard';
import { LookCard } from './LookCard';
import { BackupCard } from './BackupCard';
import { ScrobbleCard } from './ScrobbleCard';
import { MusicFoldersCard } from '../pages/Folders';
import type { FunkwhaleStatus } from '../backend/funkwhale';
import { backend, type SubsonicSettings, type JellyfinSettings, type PlexSettings, type DriveStatus, type DriveSource } from '../backend';
import { nativeCar, nativePlayback } from '../backend/native';
import { useCarConnected } from '../player/car';
import { useAppData } from '../AppData';
import { usePlayer, usePlayerState } from '../player/PlayerContext';
import { PageHead, plural } from '../pages/shared';
import { forgetLyrics } from './lyricsCache';
import { Icon } from '../ui/icons';
import { Sheet } from '../ui/Sheet';
import { SoundPanel } from './SoundPanel';
import { setKeepScreenOnEnabled, setLockScreenEnabled, useKeepScreenOnSetting, useLockScreenSetting } from '../player/keepScreen';
import { useTidalStatus } from '../tidal/TidalView';
import { TidalEmbedSection } from '../tidal/EmbedSection';
import { useSpotifyStatus } from '../spotify/SpotifyView';
import { SpotifyInAppSection, useSpotifyInApp } from '../spotify/InAppSection';
import { setStreamingOn, type StreamingService } from '../backend/streamingSwitch';
import { useStreamingOn, useStreamingSetup } from './useStreaming';
import { ImportSection } from './ImportPicker';
import type { AddedFolder, SoundCloudStatus, YouTubeAccountStatus } from '../backend';
import { useScrollToPendingService } from './StreamingMenu';
import { href } from '../ui/router';
import type { GuideId } from '../guides/guides';
import { logError } from '../log/errorLog';
import { YT_BACKGROUND, HIDE_UNUSED_SOURCES } from '../backend/features';
import { AUTO_DELETE_DAYS, autoDeleteOn, setAutoDelete } from './removedAutoDelete';

export function SettingsView() {
  const { providers, startRefresh, refresh, toast } = useAppData();
  const player = usePlayer();
  const { history } = usePlayerState();
  useScrollToPendingService();
  return (
    <div className="page settings">
      <PageHead back="#/" title="Settings" />

      <div className="settings-tools"><OpenAllButton /></div>

      <h3 className="settings-group">Look</h3>
      <LookCard />

      <h3 className="settings-group">Library</h3>
      <Fold id="sources" title="Sources" status={providers.length ? `${plural(providers.filter((p) => p.available).length, 'source')} available` : undefined}>
        {providers.map((p) => (
          <div key={p.id} className="source-line">
            <span className={`dot ${p.available ? 'ok' : 'bad'}`} />
            <Icon name={p.kind === 'local' ? 'phone' : 'cloud'} size={20} />
            <div className="grow"><div className="strong">{p.displayName}</div><div className="muted small">{p.status ?? (p.available ? 'Available' : 'Unavailable')}</div></div>
          </div>
        ))}
        {backend.addedFolders && <AddedFolders />}
        <button className="pill" onClick={startRefresh} disabled={refresh?.running}><Icon name="refresh" size={16} className={refresh?.running ? 'spin' : ''} /> {refresh?.running ? 'Refreshing…' : 'Rescan all sources'}</button>
      </Fold>
      <MusicFoldersCard />
      <ArtCard />
      <LyricsCard />
      <ArtistInfoCard />
      <RemovedSongsCard />

      <h3 className="settings-group">Playback &amp; sound</h3>
      <Fold id="sound" title="Sound">
        <SoundPanel showSleep={false} />
      </Fold>
      {nativePlayback && <BackgroundCard />}
      {backend.youtube && <ScreenCard />}
      {nativeCar && !HIDE_UNUSED_SOURCES && <CarCard />}

      <h3 className="settings-group">Streaming services</h3>
      {/* In alphabetical order. */}
      {([
        ['Audius', backend.audius && <AudiusCard key="audius" />],
        ['Mixcloud', backend.mixcloud && <MixcloudCard key="mixcloud" />],
        ['Google Drive', !HIDE_UNUSED_SOURCES && backend.drive && <DriveCard key="gdrive" source={backend.drive} spec={GDRIVE_SPEC} onChanged={() => startRefresh()} />],
        ['Funkwhale', !HIDE_UNUSED_SOURCES && backend.funkwhale && <FunkwhaleCard key="funkwhale" onSignedIn={() => { toast('Funkwhale connected — syncing library…'); startRefresh(); }} />],
        ['Emby', !HIDE_UNUSED_SOURCES && backend.settings?.saveEmby && <JellyfinForm key="emby" kind="emby" onSaved={() => { toast('Emby connected — syncing library…'); startRefresh(); }} />],
        ['Jellyfin', !HIDE_UNUSED_SOURCES && backend.settings?.saveJellyfin && <JellyfinForm key="jellyfin" kind="jellyfin" onSaved={() => { toast('Jellyfin connected — syncing library…'); startRefresh(); }} />],
        ['OneDrive', !HIDE_UNUSED_SOURCES && backend.onedrive && <DriveCard key="onedrive" source={backend.onedrive} spec={ONEDRIVE_SPEC} onChanged={() => startRefresh()} />],
        ['Plex', !HIDE_UNUSED_SOURCES && backend.settings?.startPlexSignIn && <PlexCard key="plex" onChanged={() => startRefresh()} />],
        ['SoundCloud', backend.soundcloud && <SoundCloudCard key="soundcloud" />],
        ['Spotify', backend.spotify && <SpotifyCard key="spotify" />],
        ['Subsonic', !HIDE_UNUSED_SOURCES && (backend.settings ? <SubsonicForm key="subsonic" onSaved={() => { toast('Subsonic connected — syncing library…'); startRefresh(); }} /> : (
          <Fold key="subsonic" id="subsonic" title="Subsonic / Navidrome" status="Set on the server">
            <p className="muted">In the desktop version, streaming sources are configured on the server in <code>.env</code> (<code>SUBSONIC_URL</code>, <code>SUBSONIC_USER</code>, <code>SUBSONIC_PASSWORD</code>), so credentials never reach the browser. See tunebridge.md.</p>
          </Fold>
        ))],
        ['TIDAL', backend.tidal && <TidalCard key="tidal" />],
        ['YouTube', backend.youtube && <YouTubeCard key="youtube" />],
      ] as [string, ReactNode][]).sort((a, b) => a[0].localeCompare(b[0])).map(([, card]) => card || null)}

      <h3 className="settings-group">Scrobbling &amp; stats</h3>
      {backend.scrobble && <ScrobbleCard />}
      <Fold id="history" title="Listening history" status={plural(history.length, 'song')}>
        <p className="muted small">Recently played songs shown on Home ({history.length}). Kept on this device and in backups.</p>
        <div className="actions-row">
          <a className="pill" href={href.stats()}>Your listening stats</a><button className="pill" disabled={!history.length} onClick={() => { player.clearHistory(); toast('Listening history cleared'); }}>Clear history</button></div>
      </Fold>

      <h3 className="settings-group">Backup &amp; help</h3>
      <BackupCard />
      <StorageCard />
      <ErrorLogCard />
      <AboutCard />
    </div>
  );
}

/** Opens or closes every card at once. */
function OpenAllButton() {
  const allOpen = useAllFoldsOpen();
  return <button className="pill small-pill" onClick={() => setAllFolds(!allOpen)}><Icon name="chevronDown" size={16} className={allOpen ? 'flip' : ''} /> {allOpen ? 'Close all' : 'Open all'}</button>;
}

function hostOf(url: string): string {
  try { return new URL(url).host; } catch { return url; }
}

/** Keep the screen on while a YouTube song plays (YouTube only plays while visible). */
function ScreenCard() {
  const on = useKeepScreenOnSetting();
  const lock = useLockScreenSetting();
  const youtube = useStreamingSetup().youtube;
  if (YT_BACKGROUND) return (
    <Fold id="youtube-playback" title="YouTube playback" status="Plays in the background" defaultOpen={false}>
      <p className="muted small">Tunebridge 2: YouTube songs keep playing with the screen off, the phone locked or another app open, like YouTube Premium, and in the car. Use the lock-screen and notification controls as for your other songs. This goes against YouTube's rules for its player, so this version is for your own phone only.</p>
    </Fold>
  );
  return (
    <Fold id="youtube-playback" title="YouTube playback" status={!youtube ? 'YouTube not set up' : [on && 'Screen stays on', lock && 'Over lock screen'].filter(Boolean).join(' · ') || 'Off'} defaultOpen={youtube && (on || lock)}>
      <p className="muted small">YouTube songs only play while the video is on screen (in Now Playing or the mini player's cover), so they pause when the phone locks. Minimising the app while one plays shows it in a small floating window instead. With “Keep screen on”, the screen doesn't switch off while a YouTube song plays; it only dims after 30 seconds without a touch (tap to brighten).</p>
      <label className="toggle"><input type="checkbox" checked={on} onChange={(e) => setKeepScreenOnEnabled(e.target.checked)} /> Keep screen on for YouTube</label>
      <p className="muted small">With “Show over the lock screen”, the player stays on top of the lock screen while a YouTube song is on, so it keeps playing there without unlocking. The power button still turns the screen off (no app can stop that): the song pauses and continues when you wake the phone.</p>
      <label className="toggle"><input type="checkbox" checked={lock} onChange={(e) => setLockScreenEnabled(e.target.checked)} /> Show over the lock screen</label>
    </Fold>
  );
}

/** Keep playing with the screen off: battery exemption status and shortcuts (Android only). */
function CarCard() {
  const connected = useCarConnected();
  return (
    <Fold id="android-auto" title="Android Auto" status={connected ? 'Connected to the car' : 'Not connected'} defaultOpen={false}>
      <p className="muted">
        Tunebridge shows on your car's screen with Android Auto: Recently played, Playlists and Liked songs, and the
        car's buttons control the music. {YT_BACKGROUND ? 'YouTube songs play in the car too.' : 'YouTube songs are skipped while the phone is connected to the car (YouTube needs its video showing).'} Because Tunebridge isn't from the Play Store, Android Auto needs one setting switched
        on first.
      </p>
      <GuideLink id="auto" />
    </Fold>
  );
}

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
    <Fold id="background" title="Background playback" status={unrestricted === null ? undefined : unrestricted ? 'Unrestricted' : 'Restricted by battery saving'}>
      <p className="muted small">
        Songs from your phone and your music server keep playing when the app is minimised or the phone is locked.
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
    </Fold>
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
    <Fold id="album-art" title="Album art" status={st.enabled ? (st.running ? 'Looking for covers…' : 'On') : 'Off'} defaultOpen={st.enabled}>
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
    </Fold>
  );
}

/** Library › Removed: delete removed songs for good after a week. */
function RemovedSongsCard() {
  const [on, setOn] = useState(autoDeleteOn);
  return (
    <Fold id="removed-songs" title="Removed songs" status={on ? `Deleted after ${AUTO_DELETE_DAYS} days` : 'Kept until restored or deleted'} defaultOpen={false}>
      <p className="muted small">Songs you remove go to Library › Removed. With this on, songs removed more than {AUTO_DELETE_DAYS} days ago are deleted for good when the app starts: your own music files are deleted from the phone (Android asks you to allow it first), saved Spotify and YouTube songs leave the app, and server songs stay hidden. Their play counts go too.</p>
      <label className="toggle"><input type="checkbox" checked={on} onChange={(e) => { setAutoDelete(e.target.checked); setOn(e.target.checked); }} /> Delete removed songs after {AUTO_DELETE_DAYS} days</label>
    </Fold>
  );
}

/** Online lyrics lookup (phone; the server uses FETCH_LYRICS). */
function LyricsCard() {
  const [o, setO] = useState<{ online: boolean; wifiOnly: boolean } | null>(null);
  useEffect(() => { void backend.lyricsSettings?.get().then(setO); }, []);
  if (!backend.lyricsSettings || !o) return null;
  const set = async (p: Partial<{ online: boolean; wifiOnly: boolean }>) => { setO(await backend.lyricsSettings!.set(p)); forgetLyrics(); };
  return (
    <Fold id="lyrics" title="Lyrics" status={o.online ? (o.wifiOnly ? 'Online, Wi-Fi only' : 'Online') : 'Only from song files'} defaultOpen={o.online}>
      <p className="muted small">Lyrics come from the song file first. Songs without them, including Spotify and YouTube songs, are looked up on LRCLIB (a free, open lyrics database) when they start playing. Only the song's title, artist, album and length are sent. Found lyrics are kept on the phone.</p>
      <label className="toggle"><input type="checkbox" checked={o.online} onChange={(e) => set({ online: e.target.checked })} /> Look up lyrics online</label>
      <label className="toggle"><input type="checkbox" checked={o.wifiOnly} disabled={!o.online} onChange={(e) => set({ wifiOnly: e.target.checked })} /> Only on Wi-Fi</label>
    </Fold>
  );
}

/** Artist pages' bio, facts and discography (phone; the server uses FETCH_ARTIST_INFO). */
function ArtistInfoCard() {
  const [o, setO] = useState<{ online: boolean; wifiOnly: boolean } | null>(null);
  useEffect(() => { void backend.artistInfoSettings?.get().then(setO); }, []);
  if (!backend.artistInfoSettings || !o) return null;
  const set = async (p: Partial<{ online: boolean; wifiOnly: boolean }>) => setO(await backend.artistInfoSettings!.set(p));
  return (
    <Fold id="artist-info" title="Artist info" status={o.online ? (o.wifiOnly ? 'On, Wi-Fi only' : 'On') : 'Off'} defaultOpen={o.online}>
      <p className="muted small">When you open an artist, Tunebridge looks up a short bio and photo (English Wikipedia), facts and the full discography (MusicBrainz), and similar artists with their popular songs (Deezer), also shown after a search. Only the artist's name is sent. It's kept on the phone and refreshed after 30 days.</p>
      <label className="toggle"><input type="checkbox" checked={o.online} onChange={(e) => set({ online: e.target.checked })} /> Look up artist info</label>
      <label className="toggle"><input type="checkbox" checked={o.wifiOnly} disabled={!o.online} onChange={(e) => set({ wifiOnly: e.target.checked })} /> Only on Wi-Fi</label>
    </Fold>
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
    <Fold id="subsonic" as="form" onSubmit={submit} title="Subsonic / Navidrome" status={current === undefined ? undefined : current ? `Connected · ${hostOf(current.url)}` : 'Not set up'} defaultOpen={Boolean(current)}>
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
    </Fold>
  );
}

interface CloudSpec {
  id: string; title: string; noun: string; guide: GuideId; signInLabel: string; intro: string; unavailable: string;
  roots: [{ id: 'root'; name: string }, { id: 'shared'; name: string }];
}
const GDRIVE_SPEC: CloudSpec = {
  id: 'gdrive', title: 'Google Drive', noun: 'Drive', guide: 'drive', signInLabel: 'Sign in with Google',
  intro: 'Play music from folders on your Google Drive. Pick the folders; their songs join your library and stream from Drive when played (needs internet). Tunebridge only reads your files, never changes them. Uses the same Google Cloud project as YouTube sign-in, with the Drive API turned on.',
  unavailable: 'Google Drive works in the Android app on phones with Google Play services.',
  roots: [{ id: 'root', name: 'My Drive' }, { id: 'shared', name: 'Shared with me' }],
};
const ONEDRIVE_SPEC: CloudSpec = {
  id: 'onedrive', title: 'OneDrive', noun: 'OneDrive', guide: 'onedrive', signInLabel: 'Sign in with Microsoft',
  intro: 'Play music from folders on your OneDrive (personal, work or school account). Pick the folders; their songs join your library and stream from OneDrive when played (needs internet). Tunebridge only reads your files, never changes them.',
  unavailable: 'This build of Tunebridge has no Microsoft app registration yet, so OneDrive sign-in is off. The OneDrive guide shows the app owner how to add it.',
  roots: [{ id: 'root', name: 'My files' }, { id: 'shared', name: 'Shared with me' }],
};

function DriveCard({ source: drive, spec, onChanged }: { source: DriveSource; spec: CloudSpec; onChanged: () => void }) {
  const { toast } = useAppData();
  const [st, setSt] = useState<DriveStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const load = () => drive.status().then(setSt);
  useEffect(() => { void load(); return drive.subscribe(() => void load()); }, []);

  const signIn = async () => {
    setBusy(true); setErr(null);
    try { await drive.signIn(); setPicking(true); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const signOut = async () => {
    if (!window.confirm(`Sign out of ${spec.title}? Its songs leave the library; playlists keep them as unavailable. Nothing on ${spec.noun} changes.`)) return;
    await drive.signOut(); toast(`Signed out of ${spec.title}`);
  };
  const remove = async (id: string, name: string) => {
    if (!window.confirm(`Stop using "${name}"? Its songs leave the library at the next sync. Nothing on ${spec.noun} changes.`)) return;
    await drive.removeFolder(id); onChanged();
  };
  if (!st) return null;
  const status = !st.signedIn ? 'Not signed in' : st.folders.length ? `${st.folders.length} folder${st.folders.length === 1 ? '' : 's'} · ${st.songs} songs` : 'Signed in · no folders yet';
  return (
    <Fold id={spec.id} title={spec.title} status={status} defaultOpen={st.signedIn}>
      <p className="muted small">{spec.intro}</p>
      {st.signedIn && st.account && <p className="small">Signed in as <b>{st.account}</b></p>}
      <GuideLink id={spec.guide} />
      {st.signedIn && (
        <div className="drive-folders">
          {st.folders.length === 0 && <p className="muted small">No folders yet. Add the folder that holds your music.</p>}
          {st.folders.map((f) => (
            <div key={f.id} className="drive-folder">
              <Icon name="folder" size={18} /><span>{f.name}</span>
              <button type="button" className="pill small" onClick={() => void remove(f.id, f.name)}>Remove</button>
            </div>
          ))}
        </div>
      )}
      {st.error && <div className="notice error">{st.error}</div>}
      {err && <div className="notice error">{err}</div>}
      <div className="actions-row">
        {!st.signedIn && <button type="button" className="pill accent" disabled={busy || !st.available} onClick={() => void signIn()}>{busy ? 'Signing in…' : spec.signInLabel}</button>}
        {st.signedIn && <button type="button" className="pill accent" onClick={() => setPicking(true)}>Add a folder</button>}
        {st.signedIn && <button type="button" className="pill danger" onClick={() => void signOut()}>Sign out</button>}
      </div>
      {!st.available && <p className="muted small">{spec.unavailable}</p>}
      <DriveFolderPicker source={drive} spec={spec} open={picking} onClose={() => setPicking(false)} onPick={async (f) => {
        await drive.addFolder(f); setPicking(false); toast(`Added "${f.name}" — reading its songs…`); onChanged();
      }} />
    </Fold>
  );
}

/** Walks Drive folders (My Drive / Shared with me) to pick one. */
function DriveFolderPicker({ source, spec, open, onClose, onPick }: { source: DriveSource; spec: CloudSpec; open: boolean; onClose: () => void; onPick: (f: { id: string; name: string }) => void }) {
  const [root, shared] = spec.roots;
  const [trail, setTrail] = useState<{ id: string; name: string }[]>([root]);
  const [list, setList] = useState<{ id: string; name: string }[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const here = trail[trail.length - 1];
  useEffect(() => {
    if (!open) return;
    let off = false;
    setList(null); setErr(null);
    source.browse(here.id).then((l) => { if (!off) setList(l); }, (e) => { if (!off) setErr((e as Error).message); });
    return () => { off = true; };
  }, [open, here.id]);
  useEffect(() => { if (open) setTrail([root]); }, [open]);
  const top = here.id === 'root' || here.id === 'shared';
  return (
    <Sheet open={open} onDismiss={onClose} label={`Pick a ${spec.noun} folder`}>
      <div className="drive-picker">
        <h3>Pick a folder</h3>
        <div className="drive-trail">
          {trail.length === 1 ? (
            <div className="chips">
              <button type="button" className={`chip${here.id === 'root' ? ' on' : ''}`} onClick={() => setTrail([root])}>{root.name}</button>
              <button type="button" className={`chip${here.id === 'shared' ? ' on' : ''}`} onClick={() => setTrail([shared])}>{shared.name}</button>
            </div>
          ) : (
            <button type="button" className="pill small" onClick={() => setTrail(trail.slice(0, -1))}>‹ {trail[trail.length - 2].name}</button>
          )}
          {!top && <b className="drive-here">{here.name}</b>}
        </div>
        {err && <div className="notice error">{err}</div>}
        {!list && !err && <p className="muted">Loading…</p>}
        {list && list.length === 0 && <p className="muted small">No folders in here.</p>}
        <div className="drive-list">
          {list?.map((f) => (
            <button key={f.id} type="button" className="drive-row" onClick={() => setTrail([...trail, f])}>
              <Icon name="folder" size={18} /><span>{f.name}</span><span className="muted">›</span>
            </button>
          ))}
        </div>
        <div className="actions-row">
          {!top && <button type="button" className="pill accent" onClick={() => onPick(here)}>Use "{here.name}"</button>}
          <button type="button" className="pill" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </Sheet>
  );
}

function PlexCard({ onChanged }: { onChanged: () => void }) {
  const { toast } = useAppData();
  const st = backend.settings!;
  const [current, setCurrent] = useState<PlexSettings | null | undefined>(undefined);
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const load = () => st.getPlex!().then(setCurrent);
  useEffect(() => { load(); }, []);

  // While a code is shown, ask Plex every 2 s whether it was entered.
  useEffect(() => {
    if (!code) return;
    let stop = false;
    const tick = async () => {
      if (stop) return;
      const r = await st.checkPlexSignIn!().catch((e) => ({ ok: false, message: (e as Error).message }));
      if (stop) return;
      if (r === 'waiting') { timer = window.setTimeout(tick, 2000); return; }
      setCode(null);
      setResult(r);
      if (r.ok) { await load(); toast('Plex connected — syncing library…'); onChanged(); }
    };
    let timer = window.setTimeout(tick, 2000);
    return () => { stop = true; window.clearTimeout(timer); };
  }, [code]);

  const start = async () => {
    setBusy(true); setResult(null);
    try { setCode((await st.startPlexSignIn!()).code); } catch (e) { setResult({ ok: false, message: (e as Error).message }); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!window.confirm('Sign out of Plex? Its songs are removed from the library; playlists keep them as unavailable.')) return;
    await st.removePlex!();
    setResult(null); setCode(null);
    await load();
    toast('Signed out of Plex');
  };
  const toggle = async (serverId: string, key: string, on: boolean) => {
    await st.setPlexLibrary!(serverId, key, on);
    await load();
    onChanged();
  };

  const status = current === undefined ? undefined : !current ? 'Not set up' : current.signedIn ? `Signed in as ${current.account}` : 'Signed out — sign in again';
  return (
    <Fold id="plex" title="Plex" status={status} defaultOpen={Boolean(current)}>
      <p className="muted small">Play the music on your Plex servers. You sign in on Plex's own site with a short code, so your password never goes through Tunebridge; Plex's sign-in is kept in Android's encrypted keystore. At home the phone talks to the server directly; away from home it needs Remote Access turned on in Plex.</p>
      {code && (
        <div className="plex-code">
          <p>Go to <a href="https://plex.tv/link" target="_blank" rel="noopener noreferrer"><b>plex.tv/link</b></a> (on this phone or a computer), sign in to Plex if asked, and enter:</p>
          <div className="plex-code-value" aria-label="Plex code">{code}</div>
          <p className="muted small">Waiting for Plex… This page carries on by itself once the code is entered.</p>
        </div>
      )}
      {current?.signedIn && current.servers.length > 0 && (
        <div className="plex-servers">
          {current.servers.map((sv) => (
            <div key={sv.id} className="plex-server">
              <div className="plex-server-name">{sv.name}{sv.reachable === false && <span className="muted small"> · can't reach it right now</span>}</div>
              {sv.libraries.length === 0 && <p className="muted small">No music libraries found.</p>}
              {sv.libraries.map((l) => (
                <label key={l.key} className="toggle"><input type="checkbox" checked={l.on} onChange={(e) => toggle(sv.id, l.key, e.target.checked)} /> {l.title}</label>
              ))}
            </div>
          ))}
        </div>
      )}
      {result && <div className={`notice ${result.ok ? 'ok' : 'error'}`}>{result.message}</div>}
      <div className="actions-row">
        {!code && (!current?.signedIn) && <button className="pill accent" type="button" onClick={start} disabled={busy}>{busy ? 'Getting a code…' : 'Sign in with Plex'}</button>}
        {code && <button className="pill" type="button" onClick={() => setCode(null)}>Cancel</button>}
        {current && <button className="pill danger" type="button" onClick={remove} disabled={busy}>Sign out</button>}
      </div>
    </Fold>
  );
}

/** Jellyfin and Emby share one sign-in form (same API). */
const MEDIA_FORM = {
  jellyfin: { label: 'Jellyfin', example: 'https://jellyfin.example.com or 192.168.1.20:8096' },
  emby: { label: 'Emby', example: 'https://emby.example.com or 192.168.1.20:8096' },
} as const;

/** Funkwhale: sign in on the server's own page in the browser (no password in the app). */
function FunkwhaleCard({ onSignedIn }: { onSignedIn: () => void }) {
  const { toast } = useAppData();
  const fw = backend.funkwhale!;
  const [st, setSt] = useState<FunkwhaleStatus | null>(null);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const wasSignedIn = useRef<boolean | null>(null);
  useEffect(() => {
    const load = () => fw.status().then((s) => {
      setSt(s);
      if (s.url) setUrl((u) => u || s.url!);
      if (wasSignedIn.current === false && s.signedIn) { setResult(null); onSignedIn(); }
      wasSignedIn.current = s.signedIn;
    });
    void load();
    return fw.subscribe(() => { void load(); });
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setResult(null);
    try { setResult(await fw.signIn(url)); } finally { setBusy(false); }
  };
  const signOut = async () => {
    if (!window.confirm('Sign out of Funkwhale? Its songs are removed from the library; playlists keep them as unavailable.')) return;
    await fw.signOut();
    setUrl(''); setResult(null);
    toast('Signed out of Funkwhale');
  };

  const status = !st ? undefined : st.signedIn ? `Signed in${st.user ? ` as ${st.user}` : ''} · ${st.serverName ?? ''}` : st.url ? 'Signed out — sign in again' : 'Not set up';
  return (
    <Fold id="funkwhale" as="form" onSubmit={submit} title="Funkwhale" status={status} defaultOpen={Boolean(st?.url)}>
      <p className="muted small">Play the music on a Funkwhale server: your own uploads, the libraries you follow and your favourites. You sign in on your server's own page in the browser, so your password never goes through Tunebridge; only the sign-in your server gives back is kept, in Android's encrypted keystore.</p>
      <label>Server address<input type="text" inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="https://open.audio" value={url} onChange={(e) => setUrl(e.target.value)} required /></label>
      {st?.pending && <div className="notice">Waiting for you to sign in in the browser…</div>}
      {st?.error && <div className="notice error">{st.error}</div>}
      {result && <div className={`notice ${result.ok ? 'ok' : 'error'}`}>{result.message}</div>}
      <div className="actions-row">
        <button className="pill accent" type="submit" disabled={busy}>{busy ? 'Opening…' : st?.signedIn ? 'Sign in again' : 'Sign in with Funkwhale'}</button>
        {st?.url && <button className="pill danger" type="button" onClick={signOut} disabled={busy}>Sign out</button>}
      </div>
    </Fold>
  );
}

function JellyfinForm({ kind, onSaved }: { kind: 'jellyfin' | 'emby'; onSaved: () => void }) {
  const { toast } = useAppData();
  const settings = backend.settings!;
  const { label, example } = MEDIA_FORM[kind];
  const st = kind === 'emby'
    ? { get: settings.getEmby!, save: settings.saveEmby!, remove: settings.removeEmby! }
    : { get: settings.getJellyfin!, save: settings.saveJellyfin!, remove: settings.removeJellyfin! };
  const [current, setCurrent] = useState<JellyfinSettings | null | undefined>(undefined);
  const [url, setUrl] = useState('');
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  const load = () => st.get().then((s) => {
    setCurrent(s);
    if (s) { setUrl(s.url); setUser(s.user); }
  });
  useEffect(() => { load(); }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setResult(null);
    try {
      const r = await st.save({ url, user, password });
      setResult(r);
      if (r.ok) { setPassword(''); await load(); onSaved(); }
    } finally { setBusy(false); }
  };

  const remove = async () => {
    if (!window.confirm(`Sign out of ${label}? Its songs are removed from the library; playlists keep them as unavailable.`)) return;
    await st.remove();
    setUrl(''); setUser(''); setPassword(''); setResult(null);
    await load();
    toast(`Signed out of ${label}`);
  };

  const status = current === undefined ? undefined : !current ? 'Not set up' : current.signedIn ? `Signed in as ${current.user} · ${current.serverName}` : 'Signed out — sign in again';
  return (
    <Fold id={kind} as="form" onSubmit={submit} title={label} status={status} defaultOpen={Boolean(current)}>
      <p className="muted small">Play the music on your own {label} server. Your password is sent to your server once to sign in and isn't kept; only the sign-in {label} gives back is stored, in Android's encrypted keystore. Songs play in their original quality.{kind === 'emby' && ' Use the address you open Emby at in a browser; an address ending in /emby works too.'}</p>
      <label>Server address<input type="text" inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder={example} value={url} onChange={(e) => setUrl(e.target.value)} required /></label>
      <label>User name<input autoCapitalize="off" autoCorrect="off" autoComplete="username" value={user} onChange={(e) => setUser(e.target.value)} required /></label>
      <label>Password<input type="password" autoComplete="current-password" placeholder={current?.signedIn ? 'Only needed to sign in again' : 'Leave empty if your user has none'} value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      {result && <div className={`notice ${result.ok ? 'ok' : 'error'}`}>{result.message}</div>}
      <div className="actions-row">
        <button className="pill accent" type="submit" disabled={busy}>{busy ? 'Signing in…' : current?.signedIn ? 'Sign in again' : 'Sign in'}</button>
        {current && <button className="pill danger" type="button" onClick={remove} disabled={busy}>Sign out</button>}
      </div>
    </Fold>
  );
}

function YouTubeCard() {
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

  const account = useYouTubeAccountStatus();
  const accountLine = account && (account.signedIn ? (account.name ? `Signed in as ${account.name}` : 'Signed in') : 'Not signed in');
  return (
    <ServiceFold title="YouTube" service="youtube" configured={Boolean(hasKey)} status={['API key saved', accountLine].filter(Boolean).join(' · ')} loading={hasKey === null}>
      <h4 className="fold-sub">Search and playback</h4>
      <form onSubmit={submit}>
        <p className="muted small">Search uses your own free YouTube Data API key (about 100 searches a day). It's stored in Android's encrypted keystore. Search on the <a href="#/youtube">YouTube Music</a> page, then play YouTube songs on their own or mixed with your music. They play in YouTube's own player on the Now Playing screen and are skipped while the app is in the background — that's YouTube's rule for apps like this.</p>
        <GuideLink id="youtube" />
        <label>API key<input autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder={hasKey ? '•••••••• (saved — paste a new one to replace)' : 'AIza…'} value={key} onChange={(e) => setKey(e.target.value)} required /></label>
        {result && <div className={`notice ${result.ok ? 'ok' : 'error'}`}>{result.message}</div>}
        <div className="actions-row">
          <button className="pill accent" type="submit" disabled={busy}>{busy ? 'Testing key…' : hasKey ? 'Replace & test' : 'Save & test'}</button>
          {hasKey && <button className="pill danger" type="button" onClick={remove} disabled={busy}>Remove key</button>}
        </div>
      </form>
      {backend.youtubeAccount && <>
        <h4 className="fold-sub">Your playlists</h4>
        <YouTubePlaylistsSection />
      </>}
    </ServiceFold>
  );
}

export function useYouTubeAccountStatus(): YouTubeAccountStatus | null {
  const ya = backend.youtubeAccount;
  const [st, setSt] = useState<YouTubeAccountStatus | null>(null);
  useEffect(() => {
    if (!ya) return;
    let live = true;
    const load = () => { void ya.status().then((s) => { if (live) setSt(s); }); };
    load();
    const off = ya.subscribe(load);
    return () => { live = false; off(); };
  }, [ya]);
  return st;
}

/** Sign in with Google (inside the YouTube card): pick YouTube playlists and liked music to import (search keeps using the API key). */
function YouTubePlaylistsSection() {
  const { toast } = useAppData();
  const ya = backend.youtubeAccount!;
  const st = useYouTubeAccountStatus();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const signIn = async () => {
    setBusy(true); setResult(null);
    try { setResult(await ya.signIn()); } finally { setBusy(false); }
  };
  const signOut = async () => {
    if (!window.confirm('Sign out of Google on this phone? Playlists and songs you imported stay.')) return;
    await ya.signOut(); setResult(null); toast('Signed out of Google');
  };
  if (!st) return null;
  return (
    <div>
      <p className="muted small">Sign in with Google to import your own YouTube playlists and liked music. You choose which ones; nothing is imported automatically. The guide's Part 4 shows the one-time Google Cloud setup this needs.</p>
      <p className="small">{st.signedIn ? <>Signed in{st.name ? <> as <b>{st.name}</b></> : null}</> : 'Not signed in'}</p>
      <div className="actions-row">
        {!st.signedIn && <button className="pill accent" disabled={busy || !st.available} onClick={() => void signIn()}>{busy ? 'Signing in…' : 'Sign in with Google'}</button>}
        {st.signedIn && <button className="pill danger" onClick={() => void signOut()}>Sign out</button>}
      </div>
      {!st.available && <p className="muted small">Sign in with Google works in the Android app on phones with Google Play services.</p>}
      {st.signedIn && <ImportSection source={ya} service="YouTube" sync={st.sync} />}
      {st.sync.error && <div className="notice error">{st.sync.error}</div>}
      {result && <div className={`notice ${result.ok ? 'ok' : 'error'}`}>{result.message}</div>}
    </div>
  );
}

/** Opens a bundled step-by-step setup guide (docs/guides). */
export function GuideLink({ id }: { id: GuideId }) {
  return <a className="pill guide-link" href={href.guide(id)}><Icon name="help" size={16} /> Show me how (step by step)</a>;
}

/**
 * A streaming service's folding card, with its on/off switch in the header once it's set up (or while it's off, so it
 * can be switched back on). Starts closed while the service is off or not set up.
 */
function ServiceFold({ title, service, configured, status, loading, as, onSubmit, children }: {
  title: string; service: StreamingService; configured: boolean; status: string; loading?: boolean;
  as?: 'div' | 'form'; onSubmit?: (e: FormEvent) => void; children: ReactNode;
}) {
  const on = useStreamingOn(service);
  const switchEl = (configured || !on)
    ? <input type="checkbox" role="switch" aria-label={`${title} on`} checked={on} onChange={(e) => setStreamingOn(service, e.target.checked)} />
    : null;
  return (
    <Fold id={`service-${service}`} as={as} onSubmit={onSubmit} title={title} extra={switchEl}
      status={loading ? undefined : !on ? 'Off' : configured ? status : 'Not set up'} defaultOpen={configured && on}>
      {!on && <div className="notice">Off: {title} and its songs, albums and playlists are hidden everywhere (menu, Search, library, Liked, playlists and the queue){service !== 'youtube' ? ', and your library isn\'t imported' : ''}. Nothing is deleted: switch it on and everything comes back.</div>}
      {children}
    </Fold>
  );
}

/** SoundCloud (Tunebridge 2): nothing to set up; a public profile link lets its likes and playlists be imported. */
function MixcloudCard() {
  return (
    <ServiceFold title="Mixcloud" service="mixcloud" configured status="Ready">
      <p className="muted small">
        DJ mixes and radio shows from Mixcloud. Search them from Search or the Streaming menu, no account needed. Mixes play in
        Mixcloud's own player out of sight (the cover shows), so the equalizer and crossfade don't reach them; long mixes start again
        where you stopped. They count in Your stats but aren't scrobbled. Mixcloud Select mixes are left out.
      </p>
    </ServiceFold>
  );
}

function AudiusCard() {
  return (
    <ServiceFold title="Audius" service="audius" configured status="Ready">
      <p className="muted small">
        Audius is a free, open music platform. Search it from Search or the Streaming menu, no account needed. Every song
        anyone can stream is a full song (ones for sale or for supporters only are left out), and they play in Tunebridge's
        own player, so the EQ, crossfade and visualizer work. Like a song or add it to a playlist to keep it in your library.
      </p>
    </ServiceFold>
  );
}

function SoundCloudCard() {
  const sc = backend.soundcloud!;
  const [st, setSt] = useState<SoundCloudStatus | null>(null);
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => { void sc.status().then((s) => { if (live) setSt(s); }); };
    load();
    const off = sc.subscribe(load);
    return () => { live = false; off(); };
  }, [sc]);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setResult(null);
    const r = await sc.setProfile(link);
    setResult(r); setBusy(false);
    if (r.ok) setLink(''); else logError('soundcloud', `Profile link: ${r.message}`);
  };
  return (
    <ServiceFold title="SoundCloud" service="soundcloud" configured status={st?.profile ? `Profile: ${st.profile.name}` : 'Ready'} loading={!st}>
      <p className="muted small">
        Search SoundCloud from Search or the Streaming menu, no account needed. Only free songs anyone can hear in full are
        shown (Go+ songs and previews are left out), and they play in Tunebridge's own player, so the EQ, crossfade and
        visualizer work. Tunebridge uses the key SoundCloud's own website uses, so it may stop working when SoundCloud
        changes its site; it finds a new key by itself when it can.
      </p>
      {st?.profile ? (
        <>
          <p className="small">Importing from <strong>{st.profile.name}</strong>'s public likes and playlists.</p>
          <ImportSection source={sc} service="SoundCloud" sync={st.import} />
          <div className="actions-row"><button className="pill" type="button" onClick={() => { setResult(null); void sc.removeProfile(); }}>Use another profile</button></div>
        </>
      ) : (
        <form onSubmit={(e) => void save(e)}>
          <label>Your profile link (to import your likes and playlists)<input type="url" inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="soundcloud.com/your-name" value={link} onChange={(e) => setLink(e.target.value)} /></label>
          <p className="muted small">No sign-in: only what's public on your profile can be imported.</p>
          <div className="actions-row"><button className="pill accent" type="submit" disabled={busy || !link.trim()}>{busy ? 'Checking…' : 'Use this profile'}</button></div>
        </form>
      )}
      {result && <div className={`notice ${result.ok ? 'ok' : 'error'}`}>{result.message}</div>}
    </ServiceFold>
  );
}

/** Spotify: the user's own Spotify app (client ID), sign-in, the Spotify app connection and library sync. */
function SpotifyCard() {
  const { toast } = useAppData();
  const sp = backend.spotify!;
  const st = useSpotifyStatus();
  const inApp = useSpotifyInApp();
  const [id, setId] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const act = async (fn: () => Promise<{ ok: boolean; message: string } | void>) => {
    setBusy(true); setResult(null);
    try { const r = await fn(); if (r) { setResult(r); if (!r.ok) logError('settings', r.message); } } catch (e) { logError('settings', e); setResult({ ok: false, message: (e as Error).message }); } finally { setBusy(false); }
  };
  const saveId = (e: FormEvent) => { e.preventDefault(); void act(async () => { const r = await sp.setClientId(id); if (r.ok) setId(''); return r; }); };
  const signOut = () => {
    if (!window.confirm('Sign out of Spotify on this phone? Songs and playlists you imported stay.')) return;
    void act(async () => { await sp.signOut(); toast('Signed out of Spotify'); });
  };
  const sync = st?.sync;
  return (
    <ServiceFold title="Spotify" service="spotify" configured={Boolean(st?.signedIn)} status={st?.user ? `Signed in as ${st.user}` : 'Signed in'} loading={!st}>
      <p className="muted small">
        Search Spotify on the <a href="#/spotify">Spotify</a> page and import your Liked Songs and playlists. Spotify songs play in the
        Spotify app (Spotify Premium) in the background, with the screen off too, and mix with all your other songs.
      </p>
      <GuideLink id="spotify" />
      <form onSubmit={saveId}>
        <label>Client ID<input autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder={st?.clientId ? `${st.clientId.slice(0, 6)}… (saved — paste a new one to replace)` : '32 letters and numbers'} value={id} onChange={(e) => setId(e.target.value)} required /></label>
        <div className="actions-row"><button className="pill" type="submit" disabled={busy || !id.trim()}>Save client ID</button></div>
      </form>
      {st?.clientId && (
        <>
          <p className="small">{st.signedIn ? <>Signed in{st.user ? <> as <b>{st.user}</b></> : null}{st.premium === false ? ' · Spotify Premium is needed to play songs' : ''}</> : 'Not signed in'}</p>
          <div className="actions-row">
            {!st.signedIn && <button className="pill accent" disabled={busy} onClick={() => void act(async () => { await sp.signIn(); })}>Sign in to Spotify</button>}
            {st.appInstalled === false && !inApp && <button className="pill" onClick={() => void sp.openStore()}>Install Spotify</button>}
            {st.signedIn && <button className="pill danger" disabled={busy} onClick={signOut}>Sign out</button>}
          </div>
        </>
      )}
      {st?.signedIn && <SpotifyInAppSection sp={sp} />}
      {st?.signedIn && sync && <ImportSection source={sp} service="Spotify" sync={sync} />}
      {sync?.error && <div className="notice error">{sync.error}</div>}
      {result && <div className={`notice ${result.ok ? 'ok' : 'error'}`}>{result.message}</div>}
    </ServiceFold>
  );
}

function TidalCard() {
  const { toast } = useAppData();
  const td = backend.tidal!;
  const st = useTidalStatus();
  const [id, setId] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const act = async (fn: () => Promise<{ ok: boolean; message: string } | void>) => {
    setBusy(true); setResult(null);
    try { const r = await fn(); if (r) { setResult(r); if (!r.ok) logError('settings', r.message); } } catch (e) { logError('settings', e); setResult({ ok: false, message: (e as Error).message }); } finally { setBusy(false); }
  };
  const saveId = (e: FormEvent) => { e.preventDefault(); void act(async () => { const r = await td.setClientId(id); if (r.ok) setId(''); return r; }); };
  const signOut = () => {
    if (!window.confirm('Sign out of TIDAL on this phone? Songs you saved or imported stay.')) return;
    void act(async () => { await td.signOut(); toast('Signed out of TIDAL'); });
  };
  const sync = st?.sync;
  return (
    <ServiceFold title="TIDAL" service="tidal" configured={Boolean(st?.signedIn)} status="Signed in" loading={!st}>
      <p className="muted small">
        Search TIDAL on the <a href="#/tidal">TIDAL</a> page and import your TIDAL favourites. TIDAL songs play right here through
        TIDAL's own player, with the screen off too, mixed with all your other songs. Full songs need a TIDAL subscription;
        without one TIDAL plays 30-second previews.
      </p>
      <GuideLink id="tidal" />
      <form onSubmit={saveId}>
        <label>Client ID<input autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder={st?.clientId ? `${st.clientId.slice(0, 6)}… (saved — paste a new one to replace)` : 'Letters and numbers'} value={id} onChange={(e) => setId(e.target.value)} required /></label>
        <div className="actions-row"><button className="pill" type="submit" disabled={busy || !id.trim()}>Save client ID</button></div>
      </form>
      {st?.restartNeeded && <div className="notice">Close Tunebridge (swipe it away in recent apps) and open it again to use the new client ID.</div>}
      {st?.clientId && !st.restartNeeded && (
        <>
          <p className="small">{st.signedIn ? 'Signed in to TIDAL' : 'Not signed in'}</p>
          <div className="actions-row">
            {!st.signedIn && <button className="pill accent" disabled={busy} onClick={() => void act(async () => { await td.signIn(); })}>Sign in to TIDAL</button>}
            {st.signedIn && <button className="pill danger" disabled={busy} onClick={signOut}>Sign out</button>}
          </div>
        </>
      )}
      {st?.signedIn && sync && (
        <>
          <p className="muted small">
            {sync.running ? `Importing your favourites… ${sync.progress ?? ''}`
              : sync.at ? `Imported ${plural(sync.songs, 'favourite')} · ${new Date(sync.at).toLocaleString()}`
              : 'Your TIDAL favourites haven\'t been imported yet.'}
          </p>
          <div className="actions-row"><button className="pill" disabled={sync.running} onClick={() => void td.syncLibrary()}><Icon name="refresh" size={16} /> {sync.at ? 'Update from TIDAL' : 'Import my favourites'}</button></div>
        </>
      )}
      {sync?.error && <div className="notice error">{sync.error}</div>}
      {result && <div className={`notice ${result.ok ? 'ok' : 'error'}`}>{result.message}</div>}
      {YT_BACKGROUND && <TidalEmbedSection />}
    </ServiceFold>
  );
}

/**
 * Settings › Sources › Added folders: music folders picked by hand with Android's folder picker, read in addition to
 * Android's own music index (for music it misses, e.g. folders with a .nomedia file). Rescans after each change.
 */
function AddedFolders() {
  const { startRefresh, toast } = useAppData();
  const [folders, setFolders] = useState<AddedFolder[] | null>(null);
  const [busy, setBusy] = useState(false);
  const src = backend.addedFolders!;

  useEffect(() => { void src.list().then(setFolders, () => setFolders([])); }, [src]);

  const add = async () => {
    setBusy(true);
    try {
      const f = await src.add();
      if (!f) return;
      setFolders(await src.list());
      toast(`Added "${f.name}". Looking for songs…`);
      startRefresh();
    } catch (e) {
      logError('settings', `Couldn't add the folder: ${(e as Error).message}`);
      toast(`Couldn't add the folder: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (f: AddedFolder) => {
    if (!confirm(`Stop reading "${f.name}"? Its songs leave the library (the files stay on the phone). Songs Android lists by itself stay.`)) return;
    try {
      await src.remove(f.uri);
      setFolders(await src.list());
      startRefresh();
    } catch (e) {
      toast(`Couldn't remove the folder: ${(e as Error).message}`);
    }
  };

  return (
    <div className="added-folders">
      <div className="strong">Added folders</div>
      <p className="muted small">If songs are missing, add the folder they're in. Tunebridge then reads it itself, with each song's tags and cover.</p>
      {folders?.map((f) => (
        <div key={f.uri} className="source-line">
          <Icon name="folder" size={20} />
          <div className="grow"><div className="strong">{f.name}</div><div className="muted small">{f.storage}{f.path ? ` › ${f.path.split('/').join(' › ')}` : ''}</div></div>
          <button className="icon-btn" aria-label={`Remove ${f.name}`} onClick={() => void remove(f)}><Icon name="close" size={18} /></button>
        </div>
      ))}
      <button className="pill" onClick={() => void add()} disabled={busy}><Icon name="plus" size={16} /> Add a folder</button>
    </div>
  );
}

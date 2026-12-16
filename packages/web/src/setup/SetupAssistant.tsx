import { useEffect, useState, useSyncExternalStore } from 'react';
import { backend } from '../backend';
import { nativePlayback } from '../backend/native';
import { HIDE_UNUSED_SOURCES } from '../backend/features';
import { useAppData } from '../AppData';
import { Icon } from '../ui/icons';
import { href } from '../ui/router';
import { LookPicker } from '../components/LookCard';
import { openServiceSettings, useStreamingStatus } from '../components/StreamingMenu';
import { setFoldOpen } from '../components/Fold';
import { BATTERY_ASKED_KEY } from '../player/PlayerContext';
import { finishSetup, setupPending, subscribeSetup } from './firstRun';

type Step = 'welcome' | 'music' | 'background' | 'look' | 'services' | 'done';

/** Which steps this app shows: music access and battery only in the Android app. */
export function setupSteps(native: boolean): Step[] {
  return native ? ['welcome', 'music', 'background', 'look', 'services', 'done'] : ['welcome', 'look', 'services', 'done'];
}

/**
 * First-run setup assistant: a few full-screen steps (music on this phone, background playback, the look, streaming
 * services), each skippable. Shown once on a new install; Settings › About can open it again.
 */
export function SetupAssistant() {
  const open = useSyncExternalStore(subscribeSetup, setupPending);
  if (!open) return null;
  return <Assistant />;
}

function Assistant() {
  const { startRefresh } = useAppData();
  const steps = setupSteps(Boolean(nativePlayback));
  const [i, setI] = useState(0);
  const [scanned, setScanned] = useState(false);
  const step = steps[i];
  const scan = () => { if (!scanned) { setScanned(true); void startRefresh(); } };
  const close = (how: 'done' | 'skipped') => { scan(); finishSetup(how); };
  const next = () => setI((n) => Math.min(n + 1, steps.length - 1));
  const back = () => setI((n) => Math.max(n - 1, 0));
  return (
    <div className="setup-wizard" role="dialog" aria-modal="true" aria-label="Set up Tunebridge">
      <div className="setup-top">
        {i > 0 && step !== 'done' ? <button className="icon-btn" aria-label="Back" onClick={back}><Icon name="chevronLeft" size={22} /></button> : <span />}
        <span className="setup-dots" aria-label={`Step ${i + 1} of ${steps.length}`}>{steps.map((s, n) => <span key={s} className={n === i ? 'on' : n < i ? 'past' : ''} />)}</span>
        {step !== 'done' ? <button className="pill setup-skip" onClick={() => close('skipped')}>Skip setup</button> : <span />}
      </div>
      <div className="setup-body">
        {step === 'welcome' && <Welcome />}
        {step === 'music' && <Music scanned={scanned} onAllow={scan} />}
        {step === 'background' && <Background />}
        {step === 'look' && <Look />}
        {step === 'services' && <Services onOpen={() => close('done')} />}
        {step === 'done' && <Done />}
      </div>
      <div className="setup-foot">
        {step === 'done'
          ? <button className="pill accent setup-next" onClick={() => close('done')}>Start listening</button>
          : <button className="pill accent setup-next" onClick={next}>{step === 'welcome' ? "Let's go" : 'Next'}</button>}
      </div>
    </div>
  );
}

function Welcome() {
  return (
    <div className="setup-center">
      <img src="./icon.svg" alt="" width={88} height={88} className="setup-icon" />
      <h1>Welcome to Tunebridge</h1>
      <p>All your music in one place: songs on this phone, your own music servers, streaming services and radio, in one queue.</p>
      <p className="muted">A few quick steps. You can skip any of them and change everything later in Settings.</p>
    </div>
  );
}

function Music({ scanned, onAllow }: { scanned: boolean; onAllow: () => void }) {
  const { providers, refresh } = useAppData();
  const local = providers.find((p) => p.id === 'local');
  const running = Boolean(refresh?.running);
  const ok = Boolean(local?.available);
  return (
    <div>
      <div className="setup-art"><Icon name="phone" size={40} /></div>
      <h1>Music on this phone</h1>
      <p>Tunebridge plays the music files on your phone. Android will ask whether Tunebridge may see them.</p>
      {!scanned && !ok && <button className="pill accent" onClick={onAllow}>Allow access to my music</button>}
      {scanned && running && <p className="setup-status">Looking for music…</p>}
      {local && !running && (scanned || ok) && <p className={`setup-status${ok ? ' ok' : ' warn'}`}>{ok && <Icon name="check" size={18} />} {local.status}</p>}
      {scanned && !running && !ok && (
        <>
          <p className="muted small">If you said no, you can allow it in Android's settings, or pick music folders yourself later in Settings › Sources › Add a folder.</p>
          <button className="pill" onClick={() => void nativePlayback?.openAppSettings()}>Open app settings</button>
        </>
      )}
      <p className="muted small">Music on a computer or server comes in later, under Streaming services.</p>
    </div>
  );
}

function Background() {
  const [unrestricted, setUnrestricted] = useState<boolean | null>(null);
  const check = () => { nativePlayback?.batteryStatus().then((b) => setUnrestricted(b.unrestricted), () => {}); };
  useEffect(() => {
    check();
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', onVisible);
    document.addEventListener('umpvisible', check);
    return () => { document.removeEventListener('visibilitychange', onVisible); document.removeEventListener('umpvisible', check); };
  }, []);
  return (
    <div>
      <div className="setup-art"><Icon name="clock" size={40} /></div>
      <h1>Keep playing in the background</h1>
      <p>Android saves battery by stopping apps it thinks are idle, which can stop your music with the screen off. Let Tunebridge run without that limit.</p>
      {unrestricted === true
        ? <p className="setup-status ok"><Icon name="check" size={18} /> Allowed: music keeps playing with the screen off.</p>
        : <button className="pill accent" onClick={() => { localStorage.setItem(BATTERY_ASKED_KEY, '1'); void nativePlayback?.requestUnrestrictedBattery(); }}>Allow background playback</button>}
      <p className="muted small">On Xiaomi, Redmi and POCO phones also open App settings › Battery saver › <b>No restrictions</b>, and turn on <b>Autostart</b>. On Samsung: App settings › Battery › <b>Unrestricted</b>.</p>
      <button className="pill" onClick={() => void nativePlayback?.openAppSettings()}>Open app settings</button>
    </div>
  );
}

function Look() {
  return (
    <div>
      <h1>Pick a look</h1>
      <p className="muted">Tap one to try it. You can change it any time in Settings › Look.</p>
      <LookPicker />
    </div>
  );
}

function Services({ onOpen }: { onOpen: () => void }) {
  const list = useStreamingStatus();
  const openSettingsCard = (id: string) => { onOpen(); setFoldOpen(id, true); location.hash = href.settings(); };
  return (
    <div>
      <h1>Add more music</h1>
      <p className="muted">Optional. Each one has a step-by-step guide. You can also do this later from the Streaming button.</p>
      <div className="stream-list">
        {list.map((e) => (
          <button key={e.service} className="stream-row" onClick={() => { onOpen(); if (e.light === 'ready') location.hash = e.to; else openServiceSettings(e.service); }}>
            <Icon name={e.icon} size={22} />
            <span className="grow"><span className="strong">{e.label}</span><span className="muted small">{e.light === 'ready' ? 'Ready' : e.light === 'off' ? 'Switched off' : 'Needs setting up'}</span></span>
            <span className="muted small">{e.light === 'ready' ? 'Open' : 'Set up'}</span>
          </button>
        ))}
        <div className="stream-row static">
          <Icon name="radio" size={22} />
          <span className="grow"><span className="strong">Radio &amp; Podcasts</span><span className="muted small">Free, nothing to set up</span></span>
        </div>
        {!HIDE_UNUSED_SOURCES && backend.settings && (
          <button className="stream-row" onClick={() => openSettingsCard('sources')}>
            <Icon name="cloud" size={22} />
            <span className="grow"><span className="strong">Your own music server or cloud</span><span className="muted small">Plex, Jellyfin, Subsonic, Google Drive, OneDrive…</span></span>
            <span className="muted small">Settings</span>
          </button>
        )}
      </div>
    </div>
  );
}

function Done() {
  return (
    <div className="setup-center">
      <div className="setup-art big"><Icon name="check" size={48} /></div>
      <h1>You're all set</h1>
      <p>Your music shows up in Library and Search as it's found.</p>
      <p className="muted small">Everything here can be changed in Settings. To see these steps again: Settings › About Tunebridge › Run the setup assistant.</p>
    </div>
  );
}

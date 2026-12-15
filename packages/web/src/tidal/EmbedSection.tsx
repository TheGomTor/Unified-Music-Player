import { useEffect, useRef, useState } from 'react';
import { isTidalTrack, type Track } from '@ump/core';
import { backend } from '../backend';
import { nativeSecrets, nativeTidalEmbed } from '../backend/native';
import { logError, logWarn } from '../log/errorLog';
import { useAppData } from '../AppData';
import { NostrKey } from './nostr';
import {
  EMBED_FRAME_SCRIPT, TidalEmbedPlayer, isTidalEmbedOn, markTidalEmbedTested, setTidalEmbed, subscribeTidalEmbed, wasTidalEmbedTested,
} from './embedPlayer';

interface Step { label: string; ok: boolean; detail?: string }
/** A TIDAL song that's on TIDAL's own embed examples, for when there's none in the library and no TIDAL search. */
const FALLBACK_TRACK: Track = {
  id: 'tidal:61690762', providerId: 'tidal', sourceId: '61690762', kind: 'streaming', title: 'Test song', artist: 'TIDAL',
  album: '', durationSec: null, hasArtwork: false,
};

export function useTidalEmbedOn() {
  const [on, setOn] = useState(isTidalEmbedOn);
  useEffect(() => subscribeTidalEmbed(() => setOn(isTidalEmbedOn())), []);
  return on;
}

async function testSong(): Promise<Track> {
  try {
    const own = (await backend.tracks({ provider: 'tidal', limit: 5 })).tracks.find((t) => isTidalTrack(t) && (t.durationSec ?? 0) > 60);
    if (own) return own;
  } catch { /* fall through */ }
  try {
    const st = await backend.tidal?.status();
    if (st?.signedIn) {
      const r = await backend.tidal!.searchSongs('Daft Punk Get Lucky');
      if (r.items[0]) return r.items[0];
    }
  } catch { /* fall through */ }
  return FALLBACK_TRACK;
}

/**
 * Settings › TIDAL (Tunebridge 2): full songs through TIDAL's embed player, signed in with a Nostr key that
 * Tunebridge makes. Shows the key to add at account.tidal.com, tests one song past the 30-second preview
 * mark, and only then offers the switch.
 */
export function TidalEmbedSection() {
  const { toast } = useAppData();
  const on = useTidalEmbedOn();
  const [tested, setTested] = useState(wasTidalEmbedTested);
  const [npub, setNpub] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [live, setLive] = useState<string | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const running = useRef<TidalEmbedPlayer | null>(null);

  useEffect(() => {
    void new NostrKey(nativeSecrets).publicKey().then((k) => setNpub(k.npub), (e) => logError('tidal', `Couldn't make the Nostr key: ${e instanceof Error ? e.message : e}`));
    return () => { running.current?.dispose(); };
  }, []);

  const copy = async () => {
    if (!npub) return;
    try { await navigator.clipboard.writeText(npub); toast('Copied your Nostr public key'); } catch { toast('Couldn\'t copy: select the key and copy it by hand'); }
  };

  const run = async () => {
    setBusy(true); setSteps(null); setLive(null);
    const out: Step[] = [];
    const add = (s: Step) => { out.push(s); setSteps([...out]); };
    let player: TidalEmbedPlayer | null = null;
    try {
      const inst = nativeTidalEmbed ? await nativeTidalEmbed.install({ script: EMBED_FRAME_SCRIPT }) : { supported: false, reason: 'Only in the Android app' };
      add({ label: 'Tunebridge can work with TIDAL\'s player', ok: inst.supported, detail: inst.reason });
      if (!inst.supported) return;
      add({ label: 'Your Nostr key is ready', ok: Boolean(npub) });
      const song = await testSong();
      player = new TidalEmbedPlayer(new NostrKey(nativeSecrets), () => true);
      player.visible = true;
      running.current = player;
      player.attach(stage.current);
      const r = await new Promise<Step[]>((resolve) => {
        const res: Step[] = [];
        let loaded = false, signed = false, playing = false, loginError = '';
        const done = (extra: Step[]) => { clearTimeout(timer); resolve([...res, ...extra]); };
        const timer = setTimeout(() => {
          if (!loaded) done([{ label: 'TIDAL\'s player loaded', ok: false, detail: 'nothing within 60 s' }]);
          else if (!playing) done([{ label: 'Signed in to TIDAL', ok: signed, detail: loginError || undefined }, { label: 'The song started', ok: false, detail: 'it didn\'t start within 60 s' }]);
          else done([{ label: 'Played past 30 seconds', ok: false, detail: 'it stopped or stalled' }]);
        }, 60_000);
        player!.onLogin = (s) => { if (s.state === 'error') loginError = s.message ?? 'refused'; };
        player!.onMedia = (m) => {
          if (!loaded) { loaded = true; res.push({ label: 'TIDAL\'s player loaded', ok: true }); }
          if (m.signedIn) signed = true;
          if (!m.paused && !playing) playing = true;
          setLive(`${Math.floor(m.currentTime)} s of ${m.duration ? Math.round(m.duration) : '?'} s${m.signedIn ? ' · signed in' : ''}`);
          if (m.duration > 0 && m.duration < 35) {
            done([{ label: 'Signed in to TIDAL', ok: signed, detail: loginError || (signed ? undefined : 'TIDAL didn\'t accept the key yet') },
              { label: 'Full song, not the 30-second preview', ok: false, detail: `TIDAL sent a ${Math.round(m.duration)} s preview` }]);
          } else if (m.currentTime > 32) {
            done([{ label: 'Signed in to TIDAL', ok: true }, { label: 'Full song, not the 30-second preview', ok: true, detail: `${song.title} – ${song.artist}` }]);
          }
        };
        player!.load(song, { autoplay: true }, { state: () => {}, ended: () => done([{ label: 'Full song', ok: false, detail: 'it ended early' }]), error: (msg) => done([{ label: 'The song played', ok: false, detail: msg }]) });
        player!.play();
      });
      for (const s of r) add(s);
    } catch (e) {
      add({ label: 'The test ran', ok: false, detail: e instanceof Error ? e.message : String(e) });
    } finally {
      player?.dispose();
      running.current = null;
      setBusy(false); setLive(null);
      const ok = out.length > 0 && out.every((s) => s.ok);
      const summary = out.map((s) => `${s.ok ? 'OK' : 'FAILED'} ${s.label}${s.detail ? `: ${s.detail}` : ''}`).join(' · ');
      if (ok) { markTidalEmbedTested(); setTested(true); logWarn('tidal', `TIDAL embed test passed: ${summary}`); }
      else logError('tidal', `TIDAL embed test failed: ${summary}`);
    }
  };

  return (
    <div className="inapp">
      <h3>Full songs in TIDAL's player (test)</h3>
      <p className="muted small">
        TIDAL's own embed player plays full songs for subscribers who sign in with a Nostr key added to their TIDAL account. Tunebridge made
        a key for you and keeps its secret half on this phone; it only signs TIDAL's sign-in. Add this public key to your account once:
      </p>
      <ol className="small inapp-howto">
        <li>Copy your key: <code className="nostr-key">{npub ?? 'Making your key…'}</code> <button type="button" className="pill" disabled={!npub} onClick={() => void copy()}>Copy</button></li>
        <li>Open <a href="https://account.tidal.com" target="_blank" rel="noopener noreferrer">account.tidal.com</a>, sign in, and open <b>Profile</b>.</li>
        <li>Paste it into <b>Nostr public key</b> and save.</li>
        <li>Come back and tap <b>Test full songs</b>. It plays about 35 seconds of a song below.</li>
      </ol>
      <div className="actions-row"><button className="pill" disabled={busy || !npub} onClick={() => void run()}>{busy ? 'Testing…' : 'Test full songs'}</button></div>
      <div className={`tidal-test-stage${busy ? ' on' : ''}`} ref={stage} />
      {live && <p className="muted small">{live}</p>}
      {steps && (
        <ul className="inapp-steps">
          {steps.map((s, i) => <li key={i} className={s.ok ? 'ok' : 'bad'}>{s.ok ? '✓' : '✗'} {s.label}{s.detail ? <span className="muted"> — {s.detail}</span> : null}</li>)}
        </ul>
      )}
      {steps && !busy && !steps.every((s) => s.ok) && <p className="muted small">It didn't work yet, so TIDAL songs keep playing as before. The result is in Settings › Error log.</p>}
      {(tested || on) && (
        <label className="toggle"><input type="checkbox" checked={on} onChange={(e) => setTidalEmbed(e.target.checked)} /> Play TIDAL songs in TIDAL's player (full songs)</label>
      )}
      {on && <p className="muted small">TIDAL songs show their player where the cover goes. You can't jump within a TIDAL song, and its volume and EQ are TIDAL's.</p>}
    </div>
  );
}

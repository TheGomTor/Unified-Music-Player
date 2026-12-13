import { useEffect, useState } from 'react';
import {
  CROSSFADE_MAX_S, EQ_BANDS, EQ_RANGE_DB, SPEEDS,
  allPresets, applyPreset, deletePreset, describeSpeed, savePreset, setBand,
  type SoundSettings, type Track,
} from '@ump/core';
import type { SoundSupport } from '../player/engine';
import { setSound, useSound } from '../player/soundSettings';
import { usePlayer, usePlayerState } from '../player/PlayerContext';

const hz = (f: number) => (f >= 1000 ? `${f / 1000}k` : `${f}`);
const dbText = (v: number) => `${v > 0 ? '+' : ''}${Number(v.toFixed(1))} dB`;
const SLEEP_MINUTES = [5, 10, 15, 30, 45, 60, 90];

function Switch({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="snd-switch">
      <span><span className="snd-label">{label}</span>{hint && <span className="snd-hint">{hint}</span>}</span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

function Section({ title, children, aside }: { title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="snd-section">
      <div className="snd-head"><h3>{title}</h3>{aside}</div>
      {children}
    </section>
  );
}

function Equalizer({ s }: { s: SoundSettings }) {
  const [naming, setNaming] = useState<string | null>(null);
  const presets = allPresets(s);
  const custom = s.customPresets.find((p) => p.id === s.eq.presetId);
  const update = (f: (s: SoundSettings) => SoundSettings) => setSound(f);
  return (
    <Section title="Equalizer" aside={<input type="checkbox" role="switch" aria-label="Equalizer on" checked={s.eq.enabled} onChange={(e) => update((x) => ({ ...x, eq: { ...x.eq, enabled: e.target.checked } }))} />}>
      <div className={`snd-eq${s.eq.enabled ? '' : ' off'}`}>
        <div className="chips">
          {presets.map((p) => (
            <button key={p.id} className={`chip${s.eq.presetId === p.id ? ' on' : ''}`} onClick={() => update((x) => applyPreset(x, p))}>{p.name}</button>
          ))}
          {s.eq.presetId === null && <span className="chip on">Custom</span>}
        </div>
        <div className="snd-bands" role="group" aria-label="Equalizer bands">
          {EQ_BANDS.map((f, i) => (
            <div key={f} className="snd-band">
              <span className="snd-val">{s.eq.gains[i] > 0 ? '+' : ''}{Math.round(s.eq.gains[i])}</span>
              <input type="range" className="vertical" min={-EQ_RANGE_DB} max={EQ_RANGE_DB} step={0.5} value={s.eq.gains[i]} aria-label={`${hz(f)}Hz`}
                onChange={(e) => update((x) => setBand({ ...x, eq: { ...x.eq, enabled: true } }, i, Number(e.target.value)))}
                onDoubleClick={() => update((x) => setBand(x, i, 0))} />
              <span className="snd-freq">{hz(f)}</span>
            </div>
          ))}
        </div>
        <div className="snd-slider">
          <span className="snd-label">Preamp</span>
          <input type="range" min={-EQ_RANGE_DB} max={EQ_RANGE_DB} step={0.5} value={s.eq.preampDb} aria-label="Preamp"
            onChange={(e) => update((x) => ({ ...x, eq: { ...x.eq, enabled: true, preampDb: Number(e.target.value) } }))} />
          <span className="snd-num">{dbText(s.eq.preampDb)}</span>
        </div>
        <p className="snd-hint">Lower the preamp if boosting bands makes loud songs distort. Double-tap a band to reset it.</p>
        {naming === null ? (
          <div className="snd-actions">
            <button className="pill small" onClick={() => setNaming(custom?.name ?? '')}>Save as preset</button>
            {custom && <button className="pill small danger" onClick={() => update((x) => deletePreset(x, custom.id))}>Delete “{custom.name}”</button>}
            {(s.eq.preampDb !== 0 || s.eq.gains.some((g) => g !== 0)) && <button className="pill small" onClick={() => update((x) => applyPreset(x, presets[0]))}>Reset</button>}
          </div>
        ) : (
          <form className="snd-actions" onSubmit={(e) => { e.preventDefault(); update((x) => savePreset(x, naming)); setNaming(null); }}>
            <input className="snd-name" autoFocus placeholder="Preset name" maxLength={40} value={naming} onChange={(e) => setNaming(e.target.value)} />
            <button className="pill small accent" type="submit">Save</button>
            <button className="pill small" type="button" onClick={() => setNaming(null)}>Cancel</button>
          </form>
        )}
      </div>
    </Section>
  );
}

function SleepTimer({ fade = true }: { fade?: boolean }) {
  const player = usePlayer();
  const { sleep } = usePlayerState();
  const [, tick] = useState(0);
  useEffect(() => {
    if (!sleep?.endsAt) return;
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [sleep?.endsAt]);
  let status = 'Off';
  if (sleep?.endOfTrack) status = 'Stops after this song';
  else if (sleep?.endsAt) {
    const left = Math.max(0, Math.round((sleep.endsAt - Date.now()) / 1000));
    status = `Stops in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  }
  return (
    <Section title="Sleep timer" aside={<span className="snd-num">{status}</span>}>
      <div className="chips wrap">
        <button className={`chip${!sleep ? ' on' : ''}`} onClick={() => player.setSleepTimer(null)}>Off</button>
        {SLEEP_MINUTES.map((m) => (
          <button key={m} className="chip" onClick={() => player.setSleepTimer({ minutes: m })}>{m} min</button>
        ))}
        <button className={`chip${sleep?.endOfTrack ? ' on' : ''}`} onClick={() => player.setSleepTimer({ endOfTrack: true })}>End of song</button>
      </div>
      <p className="snd-hint">{fade ? 'The music fades out over the last 10 seconds.' : 'The music stops when the timer ends.'}</p>
    </Section>
  );
}

/**
 * Every sound and playback option. In Settings (no `track`) everything is shown; in Now Playing only the
 * options that can change the current song are (Spotify and YouTube play in their own players).
 */
export function SoundPanel({ showSleep = true, track }: { showSleep?: boolean; track?: Track | null }) {
  const s = useSound();
  const player = usePlayer();
  const can: SoundSupport = track ? player.engine.soundSupport(track) : { effects: true, eq: true, levelling: true, crossfade: true, speed: true, fade: true };
  const xf = s.crossfade.seconds;
  const ext = !!track && player.engine.isExternal(track);
  return (
    <div className="sound">
      {can.eq && <Equalizer s={s} />}

      {can.crossfade && (
        <Section title="Crossfade" aside={<span className="snd-num">{xf ? `${xf} s` : 'Off'}</span>}>
          <input type="range" min={0} max={CROSSFADE_MAX_S} step={1} value={xf} aria-label="Crossfade seconds"
            onChange={(e) => setSound((x) => ({ ...x, crossfade: { ...x.crossfade, seconds: Number(e.target.value) } }))} />
          <Switch label="Keep albums gapless" hint="No crossfade between songs of the same album, so live albums and mixes stay seamless."
            checked={s.crossfade.keepAlbumsGapless} onChange={(on) => setSound((x) => ({ ...x, crossfade: { ...x.crossfade, keepAlbumsGapless: on } }))} />
          {ext && <p className="snd-hint">Your own songs fade out before this song and in after it; this song itself starts and ends at full volume.
            {track!.id.startsWith('spotify:') && ' To crossfade between Spotify songs, turn on Crossfade in the Spotify app (Settings › Playback).'}</p>}
        </Section>
      )}

      {can.speed && (
        <Section title="Playback speed" aside={<span className="snd-num">{describeSpeed(s.speed)}</span>}>
          <div className="chips wrap">
            {SPEEDS.map((v) => <button key={v} className={`chip${s.speed === v ? ' on' : ''}`} onClick={() => setSound((x) => ({ ...x, speed: v }))}>{describeSpeed(v)}</button>)}
          </div>
        </Section>
      )}

      {showSleep && <SleepTimer fade={can.fade} />}

      {(can.effects || can.levelling) && (
        <Section title="Sound">
          {can.levelling && <Switch label="Volume levelling" hint="Evens out loud and quiet songs (uses ReplayGain tags where songs have them)." checked={s.levelling} onChange={(on) => setSound((x) => ({ ...x, levelling: on }))} />}
          {can.effects && <>
            <Switch label="Skip silence" hint="Jumps over long silence at the start and end of songs." checked={s.skipSilence} onChange={(on) => setSound((x) => ({ ...x, skipSilence: on }))} />
            <Switch label="Mono audio" hint="Both ears get the whole song, e.g. with one earbud." checked={s.mono} onChange={(on) => setSound((x) => ({ ...x, mono: on }))} />
            <div className="snd-slider">
              <span className="snd-label">Balance</span>
              <span className="snd-lr">L</span>
              <input type="range" min={-1} max={1} step={0.05} value={s.balance} aria-label="Balance"
                onChange={(e) => setSound((x) => ({ ...x, balance: Math.abs(Number(e.target.value)) < 0.04 ? 0 : Number(e.target.value) }))}
                onDoubleClick={() => setSound((x) => ({ ...x, balance: 0 }))} />
              <span className="snd-lr">R</span>
            </div>
          </>}
        </Section>
      )}

      {!track && (
        <p className="snd-hint snd-note">
          These apply to your phone's songs. On the phone, Subsonic songs come straight from your server, so they
          only get crossfade, speed, levelling (with ReplayGain tags) and the sleep timer. Spotify and YouTube songs play in their own
          players: the equalizer reaches them through the phone's own sound effects where the phone allows it (for Spotify, start a
          song in Spotify once if it has no effect), and your own songs fade out before them and in after them. YouTube also gets speed
          and the sleep timer, Spotify the sleep timer. Now Playing shows just the options that work for the song that's playing. If
          music stops when the phone locks with the equalizer on, turn the equalizer off.
        </p>
      )}
    </div>
  );
}

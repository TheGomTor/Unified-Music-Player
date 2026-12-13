import type { Track } from './track';
import { albumKey, albumArtistOf } from './browse';

/**
 * Sound settings shared by the player and the Sound sheet: equalizer, crossfade, volume levelling,
 * mono/balance, playback speed and skip silence. Pure data + rules; the web player applies them.
 */

/** Centre frequencies of the 10-band equalizer (Hz), the usual ISO octave bands. */
export const EQ_BANDS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;
/** Each band (and the preamp) goes from -12 dB to +12 dB. */
export const EQ_RANGE_DB = 12;

export interface EqPreset { id: string; name: string; gains: number[] }

/** Built-in presets (dB per band, low to high). */
export const EQ_PRESETS: readonly EqPreset[] = [
  { id: 'flat', name: 'Flat', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { id: 'bass', name: 'Bass boost', gains: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0] },
  { id: 'treble', name: 'Treble boost', gains: [0, 0, 0, 0, 0, 1, 2, 4, 5, 6] },
  { id: 'vocal', name: 'Vocal', gains: [-2, -2, -1, 1, 3, 4, 3, 1, 0, -1] },
  { id: 'rock', name: 'Rock', gains: [4, 3, 2, 0, -1, -1, 1, 3, 4, 4] },
  { id: 'pop', name: 'Pop', gains: [-1, 1, 3, 4, 3, 0, -1, -1, 1, 2] },
  { id: 'jazz', name: 'Jazz', gains: [3, 2, 1, 2, -1, -1, 0, 1, 2, 3] },
  { id: 'classical', name: 'Classical', gains: [4, 3, 2, 1, -1, -1, 0, 2, 3, 4] },
  { id: 'electronic', name: 'Electronic', gains: [5, 4, 1, 0, -2, 1, 0, 1, 4, 5] },
  { id: 'loudness', name: 'Loudness', gains: [5, 4, 2, 0, -1, 0, 0, 1, 3, 4] },
  { id: 'podcast', name: 'Spoken word', gains: [-4, -3, -1, 1, 3, 4, 3, 1, -1, -3] },
];

export interface SoundSettings {
  eq: { enabled: boolean; preampDb: number; gains: number[]; presetId: string | null };
  /** The user's own saved presets. */
  customPresets: EqPreset[];
  crossfade: { seconds: number; keepAlbumsGapless: boolean };
  /** Even out loud and quiet songs (ReplayGain where known, a gentle compressor otherwise). */
  levelling: boolean;
  mono: boolean;
  /** -1 (left) … 0 … 1 (right). */
  balance: number;
  /** Playback speed, 0.5 … 2. */
  speed: number;
  skipSilence: boolean;
}

export const CROSSFADE_MAX_S = 12;
export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;

export const DEFAULT_SOUND: SoundSettings = {
  eq: { enabled: false, preampDb: 0, gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], presetId: 'flat' },
  customPresets: [],
  crossfade: { seconds: 0, keepAlbumsGapless: true },
  levelling: false,
  mono: false,
  balance: 0,
  speed: 1,
  skipSilence: false,
};

const clamp = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const db = (v: unknown) => Math.round(clamp(v, -EQ_RANGE_DB, EQ_RANGE_DB, 0) * 10) / 10;
const gains = (v: unknown) => EQ_BANDS.map((_, i) => db(Array.isArray(v) ? v[i] : 0));

/** Fill in and clamp settings read from storage (missing or bad values fall back to the defaults). */
export function normalizeSound(raw: unknown): SoundSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof SoundSettings, unknown>>;
  const eq = (r.eq && typeof r.eq === 'object' ? r.eq : {}) as Record<string, unknown>;
  const xf = (r.crossfade && typeof r.crossfade === 'object' ? r.crossfade : {}) as Record<string, unknown>;
  const custom = Array.isArray(r.customPresets) ? r.customPresets : [];
  return {
    eq: {
      enabled: eq.enabled === true,
      preampDb: db(eq.preampDb),
      gains: gains(eq.gains),
      presetId: typeof eq.presetId === 'string' ? eq.presetId : eq.presetId === null ? null : DEFAULT_SOUND.eq.presetId,
    },
    customPresets: custom
      .filter((p): p is EqPreset => Boolean(p && typeof p.id === 'string' && typeof p.name === 'string'))
      .slice(0, 20)
      .map((p) => ({ id: p.id, name: p.name.trim().slice(0, 40) || 'My preset', gains: gains(p.gains) })),
    crossfade: { seconds: Math.round(clamp(xf.seconds, 0, CROSSFADE_MAX_S, 0)), keepAlbumsGapless: xf.keepAlbumsGapless !== false },
    levelling: r.levelling === true,
    mono: r.mono === true,
    balance: Math.round(clamp(r.balance, -1, 1, 0) * 100) / 100,
    speed: clamp(r.speed, 0.5, 2, 1),
    skipSilence: r.skipSilence === true,
  };
}

/** Every preset the user can pick: the built-in ones, then their own. */
export function allPresets(s: SoundSettings): EqPreset[] { return [...EQ_PRESETS, ...s.customPresets]; }

/** Settings with a preset applied. */
export function applyPreset(s: SoundSettings, preset: EqPreset): SoundSettings {
  return { ...s, eq: { ...s.eq, enabled: true, gains: gains(preset.gains), presetId: preset.id } };
}

/** Settings with one band changed (the preset becomes "custom"). */
export function setBand(s: SoundSettings, band: number, valueDb: number): SoundSettings {
  const g = [...s.eq.gains];
  g[band] = db(valueDb);
  return { ...s, eq: { ...s.eq, gains: g, presetId: null } };
}

/** Save the current curve as the user's own preset (same name replaces it). */
export function savePreset(s: SoundSettings, name: string, id = `my-${Date.now().toString(36)}`): SoundSettings {
  const clean = name.trim().slice(0, 40) || 'My preset';
  const others = s.customPresets.filter((p) => p.name.toLowerCase() !== clean.toLowerCase());
  const existing = s.customPresets.find((p) => p.name.toLowerCase() === clean.toLowerCase());
  const preset = { id: existing?.id ?? id, name: clean, gains: [...s.eq.gains] };
  return { ...s, customPresets: [...others, preset], eq: { ...s.eq, presetId: preset.id } };
}

export function deletePreset(s: SoundSettings, id: string): SoundSettings {
  return { ...s, customPresets: s.customPresets.filter((p) => p.id !== id), eq: { ...s.eq, presetId: s.eq.presetId === id ? null : s.eq.presetId } };
}

/** Whether the equalizer actually changes the sound (enabled and not flat). */
export function eqActive(s: SoundSettings): boolean {
  return s.eq.enabled && (s.eq.preampDb !== 0 || s.eq.gains.some((g) => g !== 0));
}

/**
 * Whether any setting needs sound processing (the Web Audio graph). Crossfade, speed and ReplayGain
 * levelling work without it; the graph is only built once one of these is switched on.
 */
export function needsProcessing(s: SoundSettings): boolean {
  return eqActive(s) || s.levelling || s.mono || s.balance !== 0 || s.skipSilence;
}

/**
 * How long to crossfade from `current` into `next` (0 = play gaplessly). With "keep albums gapless",
 * songs that follow each other on the same album aren't faded, so live albums and mixes stay seamless.
 */
export function crossfadeSeconds(s: SoundSettings, current: Track | null, next: Track | null): number {
  if (!current || !next || s.crossfade.seconds <= 0) return 0;
  if (s.crossfade.keepAlbumsGapless && albumKey(albumArtistOf(current), current.album) === albumKey(albumArtistOf(next), next.album)) return 0;
  // Never fade over more than a third of either song.
  const shortest = Math.min(current.durationSec ?? Infinity, next.durationSec ?? Infinity);
  return Math.max(0, Math.min(s.crossfade.seconds, shortest / 3));
}

/**
 * Volume factor for a song's ReplayGain (levelling on): brings songs towards the same loudness.
 * Without processing the factor can only lower the volume (an audio element's volume tops out at 1).
 */
export function replayGainFactor(track: Track | null, s: SoundSettings, canBoost: boolean): number {
  if (!s.levelling || track?.replayGainDb == null || !Number.isFinite(track.replayGainDb)) return 1;
  const f = 10 ** (track.replayGainDb / 20);
  return Math.min(canBoost ? 4 : 1, f);
}

/** Equal-power crossfade curves: p goes 0 → 1 over the fade. */
export function fadeOutGain(p: number): number { return Math.cos(Math.min(1, Math.max(0, p)) * Math.PI / 2); }
export function fadeInGain(p: number): number { return Math.sin(Math.min(1, Math.max(0, p)) * Math.PI / 2); }

export function describeSpeed(speed: number): string { return `${Number(speed.toFixed(2))}×`; }

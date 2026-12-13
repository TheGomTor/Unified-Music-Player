import { describe, it, expect } from 'vitest';
import {
  DEFAULT_SOUND, EQ_BANDS, EQ_PRESETS, normalizeSound, applyPreset, setBand, savePreset, deletePreset, eqActive,
  needsProcessing, crossfadeSeconds, replayGainFactor, fadeInGain, fadeOutGain, allPresets,
} from '../src/sound';
import type { Track } from '../src/track';

const t = (id: string, album: string, durationSec = 200, extra: Partial<Track> = {}): Track => ({
  id: `local:${id}`, providerId: 'local', sourceId: id, kind: 'local', title: id, artist: 'A', album, durationSec, hasArtwork: false, ...extra,
});

describe('sound settings', () => {
  it('fills in and clamps stored settings', () => {
    expect(normalizeSound(null)).toEqual(DEFAULT_SOUND);
    const s = normalizeSound({ eq: { enabled: true, gains: [30, -30, 'x'], preampDb: 3 }, crossfade: { seconds: 40 }, balance: 5, speed: 9, customPresets: [{ id: 'm', name: '  Mine ', gains: [1] }, { bad: 1 }] });
    expect(s.eq.gains).toEqual([12, -12, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(s.crossfade).toEqual({ seconds: 12, keepAlbumsGapless: true });
    expect(s.balance).toBe(1);
    expect(s.speed).toBe(2);
    expect(s.customPresets).toEqual([{ id: 'm', name: 'Mine', gains: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0] }]);
  });

  it('has a gain for every band in every preset', () => {
    for (const p of EQ_PRESETS) expect(p.gains).toHaveLength(EQ_BANDS.length);
  });

  it('applies presets, edits bands and saves/deletes the user\'s own presets', () => {
    let s = applyPreset(DEFAULT_SOUND, EQ_PRESETS.find((p) => p.id === 'bass')!);
    expect(s.eq).toMatchObject({ enabled: true, presetId: 'bass' });
    expect(eqActive(s)).toBe(true);
    s = setBand(s, 9, 4);
    expect(s.eq.presetId).toBeNull();
    s = savePreset(s, 'Car', 'car1');
    expect(s.eq.presetId).toBe('car1');
    s = savePreset(setBand(s, 0, 0), 'car', 'other'); // same name (any case) replaces it
    expect(s.customPresets).toEqual([{ id: 'car1', name: 'car', gains: [0, 5, 4, 2, 0, 0, 0, 0, 0, 4] }]);
    expect(allPresets(s).at(-1)!.id).toBe('car1');
    s = deletePreset(s, 'car1');
    expect(s.customPresets).toEqual([]);
    expect(s.eq.presetId).toBeNull();
  });

  it('only needs processing for EQ, levelling, mono, balance or skip silence', () => {
    expect(needsProcessing(DEFAULT_SOUND)).toBe(false);
    expect(needsProcessing({ ...DEFAULT_SOUND, crossfade: { seconds: 6, keepAlbumsGapless: true }, speed: 1.5 })).toBe(false);
    expect(needsProcessing({ ...DEFAULT_SOUND, eq: { ...DEFAULT_SOUND.eq, enabled: true } })).toBe(false); // flat
    expect(needsProcessing({ ...DEFAULT_SOUND, balance: -0.2 })).toBe(true);
    expect(needsProcessing({ ...DEFAULT_SOUND, mono: true })).toBe(true);
  });

  it('crossfades between albums but keeps albums gapless, never over a third of a song', () => {
    const s = { ...DEFAULT_SOUND, crossfade: { seconds: 8, keepAlbumsGapless: true } };
    expect(crossfadeSeconds(s, t('a', 'X'), t('b', 'X'))).toBe(0);
    expect(crossfadeSeconds(s, t('a', 'X'), t('b', 'Y'))).toBe(8);
    expect(crossfadeSeconds({ ...s, crossfade: { seconds: 8, keepAlbumsGapless: false } }, t('a', 'X'), t('b', 'X'))).toBe(8);
    expect(crossfadeSeconds(s, t('a', 'X', 12), t('b', 'Y'))).toBe(4);
    expect(crossfadeSeconds(DEFAULT_SOUND, t('a', 'X'), t('b', 'Y'))).toBe(0);
  });

  it('turns ReplayGain into a volume factor only with levelling on', () => {
    const quiet = t('q', 'X', 200, { replayGainDb: 6 });
    const loud = t('l', 'X', 200, { replayGainDb: -6 });
    expect(replayGainFactor(loud, DEFAULT_SOUND, true)).toBe(1);
    const on = { ...DEFAULT_SOUND, levelling: true };
    expect(replayGainFactor(loud, on, false)).toBeCloseTo(0.501, 3);
    expect(replayGainFactor(quiet, on, false)).toBe(1); // can't go above 1 without processing
    expect(replayGainFactor(quiet, on, true)).toBeCloseTo(1.995, 3);
    expect(replayGainFactor(t('n', 'X'), on, true)).toBe(1);
  });

  it('uses equal-power fade curves', () => {
    expect(fadeOutGain(0)).toBe(1);
    expect(fadeInGain(1)).toBe(1);
    expect(fadeOutGain(0.5) ** 2 + fadeInGain(0.5) ** 2).toBeCloseTo(1);
  });
});

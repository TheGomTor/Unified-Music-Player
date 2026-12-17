import { useSyncExternalStore } from 'react';
import type { ThemeId } from './themes';

/**
 * Colour choices in Settings › Look: the Tunebridge logo's colour (in the app, the start-up screen and, if wanted, the
 * home-screen icon) and the app's accent colour (buttons and highlights). localStorage `ump.colors.v1` (in backups).
 * The start-up screen in index.html reads the same key before the app's code loads (a copy of LOGO_GRADIENTS lives there;
 * test/colors.test.ts keeps them in step).
 */
export type ColorId = 'sunset' | 'purple' | 'blue' | 'teal' | 'green' | 'orange' | 'red' | 'pink' | 'gold';
export interface ColorPreset { id: ColorId; name: string; from: string; to: string; accent: [number, number, number] }

export const COLOR_PRESETS: ColorPreset[] = [
  { id: 'sunset', name: 'Sunset', from: '#FF3D7F', to: '#FF9A3C', accent: [255, 92, 120] },
  { id: 'purple', name: 'Purple', from: '#A855F7', to: '#6366F1', accent: [168, 85, 247] },
  { id: 'blue', name: 'Blue', from: '#3B82F6', to: '#06B6D4', accent: [59, 130, 246] },
  { id: 'teal', name: 'Teal', from: '#0D9488', to: '#2DD4BF', accent: [20, 184, 166] },
  { id: 'green', name: 'Green', from: '#16A34A', to: '#84CC16', accent: [34, 197, 94] },
  { id: 'orange', name: 'Orange', from: '#EA580C', to: '#FBBF24', accent: [249, 115, 22] },
  { id: 'red', name: 'Red', from: '#DC2626', to: '#F43F5E', accent: [239, 68, 68] },
  { id: 'pink', name: 'Pink', from: '#DB2777', to: '#F472B6', accent: [236, 72, 153] },
  { id: 'gold', name: 'Gold', from: '#CA8A04', to: '#FACC15', accent: [234, 179, 8] },
];

/** The logo colour each look uses when the logo is set to "Match the look". */
export const LOOK_LOGO: Record<ThemeId, ColorId> = { classic: 'sunset', aurora: 'teal', neon: 'purple', studio: 'red', daylight: 'orange', vinyl: 'gold' };

export interface ColorSetting { logo: 'look' | ColorId; accent: 'cover' | ColorId; homeIcon: boolean }
export const COLORS_KEY = 'ump.colors.v1';
const DEFAULT: ColorSetting = { logo: 'look', accent: 'cover', homeIcon: false };
const isColor = (c: unknown): c is ColorId => COLOR_PRESETS.some((p) => p.id === c);
export const presetOf = (id: ColorId) => COLOR_PRESETS.find((p) => p.id === id)!;

export function readColors(): ColorSetting {
  try {
    const v = JSON.parse(localStorage.getItem(COLORS_KEY) ?? 'null');
    return {
      logo: isColor(v?.logo) ? v.logo : 'look',
      accent: isColor(v?.accent) ? v.accent : 'cover',
      homeIcon: v?.homeIcon === true,
    };
  } catch { return { ...DEFAULT }; }
}

/** The logo colour on screen for a setting and the look shown. */
export function logoColor(s: Pick<ColorSetting, 'logo'>, look: ThemeId): ColorId {
  return s.logo === 'look' ? LOOK_LOGO[look] : s.logo;
}

let current: ColorSetting = readColors();
const subs = new Set<() => void>();
export function setColors(patch: Partial<ColorSetting>) {
  current = { ...current, ...patch };
  localStorage.setItem(COLORS_KEY, JSON.stringify(current));
  for (const cb of subs) cb();
}
export function useColors(): ColorSetting {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, () => current);
}

/** Keeps the home-screen icon in step with the setting (the phone changes it when the app leaves the screen). */
export function homeIconName(s: ColorSetting, look: ThemeId): ColorId {
  return s.homeIcon ? logoColor(s, look) : 'sunset';
}

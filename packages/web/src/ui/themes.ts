import { useSyncExternalStore } from 'react';
import { nativePlayback } from '../backend/native';
import '@fontsource-variable/manrope';
import '@fontsource-variable/inter';
import '@fontsource-variable/space-grotesk';
import '@fontsource-variable/dm-sans';
import '@fontsource-variable/fraunces';
import '../themes.css';

/**
 * Looks picked in Settings › Look. "classic" is the original dark look (no data-theme); the others are rules in
 * themes.css under <html data-theme="…">. Every look keeps the album-art accent except Neon Aurora (fixed purple + cyan). "Automatic" shows Daylight while the
 * phone is in light mode and the picked look otherwise. Fonts are bundled (OFL), so nothing loads from the internet.
 */
export type ThemeId = 'classic' | 'aurora' | 'neon' | 'studio' | 'daylight' | 'vinyl';
export interface ThemeSetting { theme: ThemeId; auto: boolean }
export interface ThemeInfo { id: ThemeId; name: string; blurb: string; light?: boolean; fixedAccent?: boolean; preview: { bg: string; card: string; text: string; font: string; radius: number } }

export const THEMES: ThemeInfo[] = [
  { id: 'classic', name: 'Classic', blurb: 'The original dark look', preview: { bg: '#09090c', card: '#1b1b22', text: '#f4f4f6', font: 'system-ui, sans-serif', radius: 10 } },
  { id: 'aurora', name: 'Aurora Glass', blurb: 'Deep blue, frosted glass, glowing colour', preview: { bg: '#060912', card: '#1a2034', text: '#eef2ff', font: '"Manrope Variable", sans-serif', radius: 14 } },
  { id: 'neon', name: 'Neon Aurora', blurb: 'Aurora glows, purple–blue neon, always purple', fixedAccent: true, preview: { bg: '#05060f', card: '#1b1640', text: '#f1f2ff', font: '"Manrope Variable", sans-serif', radius: 18 } },
  { id: 'studio', name: 'Studio', blurb: 'Pure black, sharp edges, mono labels', preview: { bg: '#000', card: '#141414', text: '#fafafa', font: '"Space Grotesk Variable", sans-serif', radius: 4 } },
  { id: 'daylight', name: 'Daylight', blurb: 'Light and calm, for bright places', light: true, preview: { bg: '#f5f3ee', card: '#ffffff', text: '#17171c', font: '"Inter Variable", sans-serif', radius: 12 } },
  { id: 'vinyl', name: 'Vinyl', blurb: 'Warm browns, serif titles, round covers', preview: { bg: '#15100c', card: '#2a2119', text: '#f7ede0', font: '"Fraunces Variable", serif', radius: 999 } },
];

export const THEME_KEY = 'ump.theme.v1';
const DEFAULT: ThemeSetting = { theme: 'classic', auto: false };
const isTheme = (t: unknown): t is ThemeId => THEMES.some((x) => x.id === t);

export function readTheme(): ThemeSetting {
  try {
    const v = JSON.parse(localStorage.getItem(THEME_KEY) ?? 'null');
    return { theme: isTheme(v?.theme) ? v.theme : DEFAULT.theme, auto: v?.auto === true };
  } catch { return { ...DEFAULT }; }
}

/** The look on screen: Daylight in the phone's light mode when Automatic is on, else the picked one. */
export function effectiveTheme(s: ThemeSetting, phoneLight: boolean): ThemeId {
  return s.auto && phoneLight ? 'daylight' : s.theme;
}

const lightQuery = () => (typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: light)') : null);
let current: ThemeSetting = readTheme();
const subs = new Set<() => void>();

export function applyTheme() {
  const eff = effectiveTheme(current, Boolean(lightQuery()?.matches));
  const root = document.documentElement;
  if (eff === 'classic') delete root.dataset.theme; else root.dataset.theme = eff;
  const light = eff === 'daylight';
  root.style.colorScheme = light ? 'light' : 'dark';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta && light) meta.setAttribute('content', '#f5f3ee');
  void nativePlayback?.setLightBars({ light }).catch(() => {});
}

export function setTheme(patch: Partial<ThemeSetting>) {
  current = { ...current, ...patch };
  localStorage.setItem(THEME_KEY, JSON.stringify(current));
  applyTheme();
  for (const cb of subs) cb();
}

/** Applies the saved look now and follows the phone's light/dark mode. Call once at start-up. */
export function installTheme() {
  current = readTheme();
  applyTheme();
  lightQuery()?.addEventListener('change', () => { applyTheme(); for (const cb of subs) cb(); });
}

export function useThemeSetting(): ThemeSetting {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, () => current);
}

export function useEffectiveTheme(): ThemeId {
  useThemeSetting();
  return effectiveTheme(current, Boolean(lightQuery()?.matches));
}

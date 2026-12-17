import { useEffect, useState } from 'react';
import type { Track } from '@ump/core';
import { backend } from '../backend';
import { presetOf, useColors } from './colors';

/**
 * Album-art colors: the accent and background glow follow the playing song's cover.
 * The image is sampled on a tiny canvas; cross-origin covers that can't be read fall back
 * to the default accent.
 */
export interface ArtColor { r: number; g: number; b: number }
export const DEFAULT_ACCENT: ArtColor = { r: 139, g: 92, b: 246 };

const cache = new Map<string, ArtColor | null>();

function rgbToHsl({ r, g, b }: ArtColor) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h / 6, s, l };
}

function hslToRgb(h: number, s: number, l: number): ArtColor {
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return { r: f(0), g: f(8), b: f(4) };
}

/** Pick a vivid, readable color from RGBA pixels (exported for tests). */
export function pickColor(data: Uint8ClampedArray): ArtColor | null {
  let r = 0, g = 0, b = 0, w = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const px = { r: data[i], g: data[i + 1], b: data[i + 2] };
    const { s, l } = rgbToHsl(px);
    // Favor saturated mid-tones; near-black/white pixels barely count.
    const weight = 0.05 + s * s * (1 - Math.abs(l - 0.5) * 1.6);
    if (weight <= 0) continue;
    r += px.r * weight; g += px.g * weight; b += px.b * weight; w += weight;
  }
  if (!w) return null;
  const { h, s } = rgbToHsl({ r: r / w, g: g / w, b: b / w });
  if (s < 0.12) return null; // greyscale cover: keep the default accent
  return hslToRgb(h, Math.max(0.45, Math.min(s, 0.85)), 0.62);
}

function sample(url: string): Promise<ArtColor | null> {
  if (cache.has(url)) return Promise.resolve(cache.get(url)!);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 24;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, 24, 24);
        const color = pickColor(ctx.getImageData(0, 0, 24, 24).data);
        cache.set(url, color);
        resolve(color);
      } catch { cache.set(url, null); resolve(null); } // tainted canvas (cross-origin cover)
    };
    img.onerror = () => { cache.set(url, null); resolve(null); };
    img.src = url;
  });
}

export function useArtColor(track: Track | null): ArtColor {
  const [color, setColor] = useState<ArtColor>(DEFAULT_ACCENT);
  const url = track?.hasArtwork ? backend.artworkUrl(track, 160) : null;
  useEffect(() => {
    let live = true;
    if (!url) { setColor(DEFAULT_ACCENT); return; }
    sample(url).then((c) => { if (live) setColor(c ?? DEFAULT_ACCENT); });
    return () => { live = false; };
  }, [url]);
  return color;
}

/** Publish the color as CSS variables on <html> so every component can use it. */
export function useApplyTheme(cover: ArtColor) {
  const { accent } = useColors();
  useEffect(() => {
    const root = document.documentElement.style;
    // A colour picked in Settings › Look replaces the cover's; "important" so it also wins over Neon Aurora's fixed purple.
    const fixed = accent === 'cover' ? null : presetOf(accent).accent;
    const color = fixed ? { r: fixed[0], g: fixed[1], b: fixed[2] } : cover;
    const prio = fixed ? 'important' : '';
    root.setProperty('--accent', `rgb(${color.r} ${color.g} ${color.b})`, prio);
    root.setProperty('--accent-rgb', `${color.r} ${color.g} ${color.b}`, prio);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta && document.documentElement.dataset.theme !== 'daylight') meta.setAttribute('content', `rgb(${Math.round(color.r * 0.12 + 8)}, ${Math.round(color.g * 0.12 + 8)}, ${Math.round(color.b * 0.12 + 11)})`);
  }, [cover, accent]);
}

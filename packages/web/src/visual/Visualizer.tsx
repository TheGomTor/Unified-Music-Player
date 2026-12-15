import { useEffect, useRef, useState } from 'react';
import type { Track } from '@ump/core';
import { usePlayer } from '../player/PlayerContext';
import { Artwork } from '../components/common';
import { barLevels, bassLevel, decay, readVisualStyle, saveVisualStyle, VISUAL_STYLES, type VisualStyle } from './math';

interface Particle { x: number; y: number; vx: number; vy: number; life: number; size: number }

/**
 * Now Playing's visualizer: reads the sound of our own songs (phone, cloud and server songs) through Web Audio and
 * draws it. It only runs while it's on screen and the app is in front; the engine keeps the routing afterwards, which
 * changes nothing you hear.
 */
export function Visualizer({ track }: { track: Track }) {
  const player = usePlayer();
  const [style, setStyle] = useState<VisualStyle>(() => readVisualStyle());
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => player.engine.startVisualizing(), [player, track.id]);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ctx = el.getContext('2d');
    if (!ctx) return;
    const spec = new Uint8Array(1024);
    const wave = new Uint8Array(2048);
    let bars: number[] = [];
    let glow = 0;
    const particles: Particle[] = [];
    let raf = 0;
    let hidden = typeof document !== 'undefined' && document.hidden;

    const size = () => {
      const r = el.getBoundingClientRect();
      const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
      const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
      if (el.width !== w || el.height !== h) { el.width = w; el.height = h; }
      return { w, h, dpr };
    };
    const accent = () => getComputedStyle(el).getPropertyValue('--accent').trim() || '#8b5cf6';

    const frame = () => {
      raf = 0;
      if (hidden) return;
      const { w, h, dpr } = size();
      const color = accent();
      const got = player.engine.readSpectrum(spec);
      if (!got) spec.fill(0);
      ctx.clearRect(0, 0, w, h);
      if (style === 'bars') {
        const n = Math.max(16, Math.min(64, Math.floor(w / (14 * dpr))));
        bars = decay(bars, barLevels(spec, n), 0.88);
        const gap = 4 * dpr, bw = (w - gap * (n - 1)) / n;
        const grad = ctx.createLinearGradient(0, h, 0, 0);
        grad.addColorStop(0, color); grad.addColorStop(1, 'rgba(255,255,255,0.85)');
        ctx.fillStyle = grad;
        bars.forEach((v, i) => {
          const bh = Math.max(3 * dpr, v * h * 0.92);
          roundRect(ctx, i * (bw + gap), h - bh, bw, bh, Math.min(bw / 2, 6 * dpr));
        });
      } else if (style === 'ring') {
        const n = 72;
        bars = decay(bars, barLevels(spec, n / 2), 0.88);
        const cx = w / 2, cy = h / 2, r0 = Math.min(w, h) * 0.3, len = Math.min(w, h) * 0.18;
        ctx.strokeStyle = color; ctx.lineCap = 'round'; ctx.lineWidth = Math.max(2, (2 * Math.PI * r0) / n * 0.55);
        for (let i = 0; i < n; i++) {
          const v = bars[i < n / 2 ? i : n - 1 - i] ?? 0; // mirrored, so the ring is symmetric
          const a = (i / n) * Math.PI * 2 - Math.PI / 2;
          const r1 = r0 + 4 * dpr, r2 = r1 + 2 * dpr + v * len;
          ctx.globalAlpha = 0.45 + v * 0.55;
          ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1); ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2); ctx.stroke();
        }
        ctx.globalAlpha = 1;
      } else if (style === 'wave') {
        if (!player.engine.readWave(wave)) wave.fill(128);
        ctx.lineWidth = 3 * dpr; ctx.strokeStyle = color; ctx.lineJoin = 'round';
        ctx.shadowColor = color; ctx.shadowBlur = 12 * dpr;
        ctx.beginPath();
        const step = Math.max(1, Math.floor(wave.length / (w / dpr)));
        for (let i = 0, x = 0; i < wave.length; i += step, x += (w * step) / wave.length) {
          const y = h / 2 + ((wave[i] - 128) / 128) * h * 0.42;
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.shadowBlur = 0;
      } else {
        const bass = bassLevel(spec);
        glow = Math.max(bass, glow * 0.9);
        const cx = w / 2, cy = h / 2, base = Math.min(w, h) * 0.22;
        const r = base * (1 + glow * 0.7);
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r * 1.8);
        g.addColorStop(0, color); g.addColorStop(0.45, withAlpha(color, 0.35)); g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, r * 1.8, 0, Math.PI * 2); ctx.fill();
        if (bass > 0.55 && particles.length < 160) {
          for (let i = 0; i < Math.round(bass * 6); i++) {
            const a = Math.random() * Math.PI * 2, sp = (1.5 + Math.random() * 3 * bass) * dpr;
            particles.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1, size: (1.5 + Math.random() * 2.5) * dpr });
          }
        }
        ctx.fillStyle = color;
        for (let i = particles.length - 1; i >= 0; i--) {
          const p = particles[i];
          p.x += p.vx; p.y += p.vy; p.life -= 0.018;
          if (p.life <= 0) { particles.splice(i, 1); continue; }
          ctx.globalAlpha = p.life; ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); ctx.fill();
        }
        ctx.globalAlpha = 1;
      }
      raf = requestAnimationFrame(frame);
    };
    const start = () => { if (!raf && !hidden) raf = requestAnimationFrame(frame); };
    // Stop drawing while the app is in the background or the screen is off (the phone keeps the page "visible" in Tunebridge 2).
    const onHide = () => { hidden = true; if (raf) { cancelAnimationFrame(raf); raf = 0; } };
    const onShow = () => { hidden = false; start(); };
    const onVis = () => (document.hidden ? onHide() : onShow());
    document.addEventListener('visibilitychange', onVis);
    document.addEventListener('umphidden', onHide);
    document.addEventListener('umpvisible', onShow);
    start();
    return () => {
      if (raf) cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', onVis);
      document.removeEventListener('umphidden', onHide);
      document.removeEventListener('umpvisible', onShow);
    };
  }, [player, style]);

  const pick = (s: VisualStyle) => { setStyle(s); saveVisualStyle(s); };
  return (
    <div className={`visualizer vis-${style}`}>
      <div className="vis-stage">
        {style === 'ring' && <div className="vis-ring-art"><Artwork track={track} size="fill" className="round" /></div>}
        <canvas ref={canvas} className="vis-canvas" aria-label={`Visualizer: ${style}`} />
      </div>
      <div className="vis-styles" role="radiogroup" aria-label="Visualizer style">
        {VISUAL_STYLES.map((s) => (
          <button key={s.id} className={`chip${style === s.id ? ' on' : ''}`} role="radio" aria-checked={style === s.id} onClick={() => pick(s.id)}>{s.label}</button>
        ))}
      </div>
    </div>
  );
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.fill();
}

/** "#a855f7" or "rgb(…)" with an alpha (other colour forms are returned as they are). */
function withAlpha(color: string, a: number): string {
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  if (hex) { const n = parseInt(hex[1], 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; }
  const rgb = /^rgba?\(([^)]+)\)$/.exec(color);
  if (rgb) {
    const [r, g, b] = rgb[1].split(/[\s,/]+/).filter(Boolean);
    if (r && g && b) return `rgba(${r},${g},${b},${a})`;
  }
  return 'rgba(139,92,246,' + a + ')';
}

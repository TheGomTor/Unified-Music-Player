import { useEffect, useRef, useState } from 'react';
import type { Track } from '@ump/core';
import { isYouTubeTrack, nowShowing } from '@ump/core';
import { backend } from '../backend';
import { nativeWidget, type WidgetAction, type WidgetUpdate } from '../backend/native';
import type { ArtColor } from '../ui/theme';
import { useAppData } from '../AppData';
import { usePlayer, usePlayerState } from './PlayerContext';
import type { PlayerSnapshot } from './controller';

/** What the home-screen widget shows for this player state. */
export function widgetState(s: Pick<PlayerSnapshot, 'current' | 'engine'> & { onAir?: PlayerSnapshot['onAir'] }, liked: boolean, color: ArtColor,
  yt: { play: boolean; next: boolean; previous: boolean } = { play: false, next: false, previous: false }): WidgetUpdate {
  const t = s.current;
  const st = s.engine.status;
  return {
    hasTrack: t !== null,
    title: t ? nowShowing(t, s.onAir ?? null).title : '',
    artist: t ? nowShowing(t, s.onAir ?? null).artist : '',
    playing: t !== null && (st === 'playing' || st === 'loading'),
    liked: t !== null && liked,
    color: argb(color),
    position: Math.max(0, Math.round((s.engine.currentTime || 0) * 1000)),
    duration: Math.max(0, Math.round((s.engine.duration ?? t?.durationSec ?? 0) * 1000)),
    ytPlay: t !== null && yt.play, ytNext: t !== null && yt.next, ytPrev: t !== null && yt.previous,
  };
}

/** 0xFFRRGGBB as a signed 32-bit number, the way Android stores colours. */
export function argb(c: ArtColor): number {
  const n = (0xff << 24) | ((c.r & 0xff) << 16) | ((c.g & 0xff) << 8) | (c.b & 0xff);
  return n | 0;
}

/** The cover as base64 JPEG (≤320 px) the phone can draw; null if the page can't read it (other site). */
async function coverData(url: string): Promise<string | null> {
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    const bmp = await createImageBitmap(await r.blob());
    const size = Math.min(320, Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    // Centre-crop to a square.
    const side = Math.min(bmp.width, bmp.height);
    ctx.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, size, size);
    bmp.close();
    return c.toDataURL('image/jpeg', 0.88).split(',')[1] ?? null;
  } catch {
    return null;
  }
}

async function sendCover(t: Track | null) {
  if (!nativeWidget) return;
  const url = t?.hasArtwork ? backend.artworkUrl(t, 320) : null;
  if (!url) { await nativeWidget.setCover({}); return; }
  const data = await coverData(url);
  if (data) await nativeWidget.setCover({ data });
  else if (/^https?:/.test(url) && new URL(url, location.href).origin !== location.origin) await nativeWidget.setCover({ url });
  else await nativeWidget.setCover({});
}

/**
 * Keeps the Android home-screen widgets in step with the player and handles their buttons. A widget
 * tap that opened the app plays and then sends the app back to the background; for a YouTube song
 * (which only plays visibly) it shrinks into the floating picture-in-picture window instead.
 */
export function useHomeWidget(color: ArtColor, openNowPlaying: () => void) {
  const c = usePlayer();
  const s = usePlayerState();
  const { isLiked, setLiked } = useAppData();
  const t = s.current;
  const liked = t ? isLiked(t.id) : false;
  const [refresh, setRefresh] = useState(0);
  const afterPlay = useRef(false);
  const latest = useRef({ t, liked, setLiked, openNowPlaying });
  latest.current = { t, liked, setLiked, openNowPlaying };

  useEffect(() => {
    if (!nativeWidget) return;
    const a = nativeWidget.addListener('action', ({ action, launched }: { action: WidgetAction; launched: boolean }) => {
      const cur = latest.current;
      if (launched && (action === 'play' || action === 'next' || action === 'previous')) {
        afterPlay.current = true;
        // The app is in front now (it may not have said so yet): don't skip a YouTube song as if hidden.
        c.setHidden(false);
      }
      switch (action) {
        case 'play': c.play(); break;
        case 'pause': c.pause(); break;
        case 'next': c.next(); break;
        case 'previous': c.previous(); break;
        case 'like': if (cur.t) void cur.setLiked([cur.t], !cur.liked); break;
        case 'open': cur.openNowPlaying(); break;
      }
    });
    const r = nativeWidget.addListener('refresh', () => setRefresh((n) => n + 1));
    return () => { void a.then((h) => h.remove()); void r.then((h) => h.remove()); };
  }, [c]);

  // Opened by a widget tap: once the song plays, go back to where the user was, or, for a YouTube
  // song (it only plays visibly), shrink into the floating window.
  const playing = s.engine.status === 'playing';
  useEffect(() => {
    if (!nativeWidget || !afterPlay.current || !playing) return;
    afterPlay.current = false;
    if (t && isYouTubeTrack(t)) void nativeWidget.enterPip().catch(() => {});
    else void nativeWidget.toBack().catch(() => {});
  }, [playing, t]);

  const pastRestart = s.engine.currentTime > 3;
  const st = widgetState(s, liked, color, {
    play: c.landsOnVisibleOnly('play'), next: c.landsOnVisibleOnly('next'), previous: c.landsOnVisibleOnly('previous'),
  });
  // Progress for the large widget: resent every 15 s while playing, and on every change.
  const coarse = Math.floor(s.engine.currentTime / 15);
  useEffect(() => {
    if (!nativeWidget) return;
    void nativeWidget.update(st).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st.hasTrack, st.title, st.artist, st.playing, st.liked, st.color, st.duration, st.ytPlay, st.ytNext, st.ytPrev,
    t?.id, coarse, pastRestart, s.queue, refresh]);

  const coverKey = t ? `${t.id}|${t.hasArtwork ? backend.artworkUrl(t, 320) : ''}` : '';
  useEffect(() => {
    if (!nativeWidget) return;
    void sendCover(t).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coverKey, refresh]);
}

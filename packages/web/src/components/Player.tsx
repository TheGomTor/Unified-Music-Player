import { useEffect, useRef, useState } from 'react';
import { mainArtistOf, formatDuration, isMixcloudTrack, isRadioOrPodcast, isYouTubeTrack, nowShowing, playOrder, type Track } from '@ump/core';
import { useMixcloudPlayer, usePlayer, usePlayerState, useTidalEmbed, useYouTubePlayer } from '../player/PlayerContext';
import { useTrackMenu } from '../ui/TrackMenu';
import { useDragDismiss } from '../ui/gestures';
import { useBackLayer } from '../ui/layers';
import { Icon } from '../ui/icons';
import { go, href } from '../ui/router';
import { Artwork, SourceBadge } from './common';
import { LikeButton } from './Like';
import { SongStats } from './Stars';
import { LyricsPanel } from './Lyrics';
import { Visualizer } from '../visual/Visualizer';
import { QueueList } from './QueueList';
import { EndlessSwitch } from './QueueTools';
import { usePip } from '../ui/pip';
import { Sheet } from '../ui/Sheet';
import { SoundPanel } from './SoundPanel';
import { useAppData } from '../AppData';
import { nativeCast } from '../backend/native';
import { useCastStatus } from '../player/cast';

function useProgress() {
  const { engine, current } = usePlayerState();
  const duration = engine.duration ?? current?.durationSec ?? 0;
  return { duration, time: engine.currentTime, buffered: engine.bufferedEnd };
}

export function Scrubber({ big = false }: { big?: boolean }) {
  const player = usePlayer();
  const { current } = usePlayerState();
  const { duration, time, buffered } = useProgress();
  const [scrub, setScrub] = useState<number | null>(null);
  const t = scrub ?? time;
  const pct = duration ? (t / duration) * 100 : 0;
  const buf = duration ? Math.min(100, (buffered / duration) * 100) : 0;
  const commit = () => { if (scrub != null) { player.seek(scrub); setScrub(null); } };
  return (
    <div className={`scrubber${big ? ' big' : ''}`}>
      <div className="scrub" style={{ ['--pct' as string]: `${pct}%`, ['--buf' as string]: `${buf}%` }}>
        <input type="range" min={0} max={duration || 1} step={0.1} value={Math.min(t, duration || 1)} disabled={!current || !duration || !player.canSeek(current)}
          aria-label="Seek" aria-valuetext={`${formatDuration(t)} of ${formatDuration(duration)}`}
          onChange={(e) => setScrub(Number(e.target.value))} onPointerUp={commit} onKeyUp={commit} onPointerCancel={() => setScrub(null)} />
      </div>
      <div className="scrub-times"><span>{formatDuration(t)}</span><span>{duration ? `-${formatDuration(Math.max(0, duration - t))}` : current?.providerId === 'radio' ? 'LIVE' : '--:--'}</span></div>
    </div>
  );
}

export function PlayButton({ size = 'md' }: { size?: 'sm' | 'md' | 'lg' }) {
  const player = usePlayer();
  const { engine, current } = usePlayerState();
  const playing = engine.status === 'playing' || engine.status === 'loading';
  return (
    <button className={`play-btn ${size}`} onClick={(e) => { e.stopPropagation(); player.toggle(); }} disabled={!current} aria-label={playing ? 'Pause' : 'Play'} title="Play/Pause (Space)">
      {engine.status === 'loading' ? <span className="spinner" /> : <Icon name={playing ? 'pause' : 'play'} size={size === 'lg' ? 30 : size === 'md' ? 22 : 20} />}
    </button>
  );
}

export function Transport({ size = 'md' }: { size?: 'md' | 'lg' }) {
  const player = usePlayer();
  const s = usePlayerState();
  const { queue, current } = s;
  const ic = size === 'lg' ? 30 : 22;
  return (
    <div className={`transport ${size}`}>
      <button className={`icon-btn${queue.shuffle ? ' on' : ''}`} onClick={() => player.toggleShuffle()} aria-pressed={queue.shuffle} aria-label="Shuffle" title="Shuffle (S)"><Icon name="shuffle" size={ic - 6} /></button>
      <button className="icon-btn" onClick={() => player.previous()} disabled={!current} aria-label="Previous" title="Previous (Shift+←)"><Icon name="prev" size={ic} /></button>
      <PlayButton size={size === 'lg' ? 'lg' : 'md'} />
      <button className="icon-btn" onClick={() => player.next()} disabled={!s.canNext} aria-label="Next" title="Next (Shift+→)"><Icon name="next" size={ic} /></button>
      <button className={`icon-btn${queue.repeat !== 'off' ? ' on' : ''}`} onClick={() => player.cycleRepeat()} aria-label={`Repeat: ${queue.repeat}`} title={`Repeat: ${queue.repeat} (R)`}>
        <Icon name={queue.repeat === 'one' ? 'repeatOne' : 'repeat'} size={ic - 6} />
      </button>
    </div>
  );
}

export function Volume() {
  const player = usePlayer();
  const { engine } = usePlayerState();
  const v = engine.muted ? 0 : engine.volume;
  return (
    <div className="volume-wrap">
      <button className="icon-btn" onClick={() => player.setMuted(!engine.muted)} aria-label={engine.muted ? 'Unmute' : 'Mute'} title="Mute (M)">
        <Icon name={v === 0 ? 'mute' : v < 0.5 ? 'volumeLow' : 'volume'} size={20} />
      </button>
      <input className="volume" type="range" min={0} max={1} step={0.01} value={v} aria-label="Volume" style={{ ['--pct' as string]: `${v * 100}%` }}
        onChange={(e) => { player.setMuted(false); player.setVolume(Number(e.target.value)); }} />
    </div>
  );
}

/** Phone: compact player above the tab bar. Tap or swipe up opens the full-screen player. */
/**
 * A YouTube song in the mini player: the video plays in the cover's square (YouTube's player has to stay
 * visible). The iframe sits over this square (it never moves in the DOM), and taps pass through to the bar.
 */
/** The player that has to show on screen for this track (YouTube's, or TIDAL's embed in Tunebridge 2), or null. */
function useStagePlayer(t: Track | null | undefined) {
  const yt = useYouTubePlayer();
  const tidal = useTidalEmbed();
  const mixcloud = useMixcloudPlayer();
  if (!t) return null;
  if (isYouTubeTrack(t)) return yt;
  if (mixcloud?.handles(t)) return mixcloud;
  return tidal?.handles(t) ? tidal : null;
}

function MiniVideo({ track }: { track: Track }) {
  const yt = useStagePlayer(track)!;
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = stage.current;
    yt.attach(el);
    return () => yt.release(el);
  }, [yt]);
  return <div className="mini-video" ref={stage} data-yt-mini="1"><Artwork track={track} size={42} /></div>;
}

export function MiniPlayer({ onOpen, npOpen }: { onOpen: () => void; npOpen: boolean }) {
  const player = usePlayer();
  const s = usePlayerState();
  const { duration, time } = useProgress();
  const startY = useRef<number | null>(null);
  const staged = useStagePlayer(s.current) !== null;
  if (!s.current) return null;
  const t = s.current;
  return (
    <div className="mini" role="button" tabIndex={0} aria-label={`Now playing: ${t.title}. Open player`} onClick={onOpen} onKeyDown={(e) => { if (e.key === 'Enter') onOpen(); }}
      onPointerDown={(e) => { startY.current = e.clientY; }} onPointerUp={(e) => { if (startY.current != null && startY.current - e.clientY > 40) onOpen(); startY.current = null; }}>
      <div className="mini-progress" style={{ width: duration ? `${(time / duration) * 100}%` : 0 }} />
      {staged && !npOpen ? <MiniVideo key={t.id} track={t} /> : <Artwork track={t} size={42} />}
      <div className="mini-text"><div className="mini-title ellipsis">{nowShowing(t, s.onAir).title}</div><div className="mini-sub ellipsis">{nowShowing(t, s.onAir).artist}</div></div>
      <PlayButton size="sm" />
      <button className="icon-btn" onClick={(e) => { e.stopPropagation(); player.next(); }} disabled={!s.canNext} aria-label="Next"><Icon name="next" /></button>
    </div>
  );
}

/** Desktop: full player bar along the bottom. */
export function PlayerBar({ onOpen }: { onOpen: () => void }) {
  const s = usePlayerState();
  const t = s.current;
  return (
    <footer className="player-bar" aria-label="Player">
      <button className="pb-track" onClick={onOpen} disabled={!t} title="Open player">
        <Artwork track={t} size={56} />
        <span className="pb-text">
          <span className="mini-title ellipsis">{t?.title ?? 'Nothing playing'}</span>
          <span className="mini-sub ellipsis">{t ? t.artist : 'Pick something from your library'}</span>
        </span>
      </button>
      <div className="pb-center"><Transport /><Scrubber /></div>
      <div className="pb-right">
        <a className="icon-btn" href={href.queue()} aria-label="Queue" title="Queue"><Icon name="queue" size={20} /></a>
        <Volume />
        <button className="icon-btn" onClick={onOpen} disabled={!t} aria-label="Full-screen player" title="Full-screen player"><Icon name="expand" size={18} /></button>
      </div>
    </footer>
  );
}

/** Full-screen Now Playing: big cover, swipe down (or back) to close, swipe the cover to skip. */
/** Where YouTube's player shows while a YouTube song is current (it must be visible to play). */
function YouTubeStage({ small, track }: { small: boolean; track: Track }) {
  const yt = useStagePlayer(track)!;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = ref.current; yt.attach(el); return () => yt.release(el); }, [yt]);
  // Shown where the cover goes, at the cover's size, so a YouTube song looks like any other song.
  return <div className={small ? 'np-video small' : 'np-art np-art-video'} ref={ref} />;
}

/**
 * TIDAL's player in Now Playing: it stays laid out over the whole screen but behind Now Playing (`.tidal-host`
 * sits under it), so it keeps playing while only the song's cover shows, as for any other song.
 */
function TidalHiddenStage({ track }: { track: Track }) {
  const player = useStagePlayer(track)!;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = ref.current; player.attach(el); return () => player.release(el); }, [player]);
  return <div className="tidal-hidden-stage" ref={ref} aria-hidden="true" />;
}

export function NowPlaying({ open, onClose }: { open: boolean; onClose: () => void }) {
  const player = usePlayer();
  const s = usePlayerState();
  const openMenu = useTrackMenu();
  const dismiss = useBackLayer(open, onClose);
  const [dy, setDy] = useState(0);
  const [panel, setPanel] = useState<'cover' | 'queue' | 'lyrics' | 'visual'>('cover');
  const showQueue = panel === 'queue';
  const [showSound, setShowSound] = useState(false);
  const closeSound = useBackLayer(showSound, () => setShowSound(false));
  const drag = useDragDismiss(() => dismiss(), setDy, 120);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const pip = usePip();
  const stagePlayer = useStagePlayer(s.current);
  // TIDAL's and Mixcloud's players play out of sight with the cover showing; YouTube's video replaces the cover.
  const hiddenStage = stagePlayer !== null && !!s.current && !isYouTubeTrack(s.current);
  const staged = stagePlayer !== null && !hiddenStage;
  useEffect(() => { if (pip) setPanel('cover'); }, [pip]);
  useEffect(() => { if (open) { setDy(0); setPanel('cover'); } }, [open]);
  useEffect(() => { if (open && !s.current) dismiss(); }, [open, s.current]); // queue cleared
  if (!open || !s.current) return null;
  const t = s.current;
  const canVisual = player.engine.canVisualize(t);
  const upNext = playOrder(s.queue).length - s.queue.position - 1;

  return (
    <div className="np" role="dialog" aria-modal="true" aria-label="Now playing" style={{ transform: dy ? `translateY(${dy}px)` : undefined, transition: dy ? 'none' : undefined }}>
      <div className="np-bg"><Artwork track={t} size="fill" /></div>
      <header className="np-head" {...drag}>
        <button className="icon-btn" onClick={() => dismiss()} aria-label="Close player"><Icon name="chevronDown" size={28} /></button>
        <div className="np-head-text"><span className="eyebrow">Now playing</span><span className="small ellipsis">{t.album}</span></div>
        <CastButton />
        <button className="icon-btn" onClick={() => openMenu({ tracks: [t] })} aria-label="More actions"><Icon name="more" /></button>
      </header>
      <CastBanner />

      {hiddenStage && <TidalHiddenStage key={t.id} track={t} />}
      {staged && panel !== 'cover' && <YouTubeStage small track={t} />}
      {showQueue ? (
        <div className="np-queue"><div className="np-queue-head"><h2>Up next</h2><EndlessSwitch compact /></div><QueueList compact /></div>
      ) : panel === 'visual' && canVisual ? (
        <div className="np-visual"><Visualizer track={t} /></div>
      ) : panel === 'lyrics' ? (
        <div className="np-lyrics"><LyricsPanel track={t} /></div>
      ) : (
        <div className="np-cover" {...drag}
          onPointerDown={(e) => { drag.onPointerDown(e); swipe.current = { x: e.clientX, y: e.clientY }; }}
          onPointerUp={(e) => {
            drag.onPointerUp(e);
            const st = swipe.current; swipe.current = null;
            if (!st) return;
            const dx = e.clientX - st.x, dyy = e.clientY - st.y;
            if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dyy) * 1.5) { if (dx < 0) player.next(); else player.previous(); }
          }}>
          {staged ? <YouTubeStage small={false} track={t} /> : <Artwork key={t.id} track={t} size="fill" className="np-art" />}
        </div>
      )}

      <div className="np-info">
        <div className="np-titles">
          <h1 className="np-title">{s.onAir ? s.onAir.title : t.title}</h1>
          {s.onAir
            ? <span className="np-artist"><span className="on-air">On air</span>{s.onAir.artist ? `${s.onAir.artist} · ` : ''}{t.title}</span>
            : isRadioOrPodcast(t)
            ? <span className="np-artist">{t.artist}</span>
            : <a className="np-artist" href={href.artist(mainArtistOf(t))} onClick={(e) => { e.preventDefault(); dismiss(() => go(href.artist(mainArtistOf(t)))); }}>{t.artist}</a>}
        </div>
        <SourceBadge track={t} />
        {!isRadioOrPodcast(t) && <LikeButton track={t} size={26} />}
      </div>
      {!isRadioOrPodcast(t) && <SongStats track={t} />}
      <Scrubber big />
      <Transport size="lg" />
      {s.engine.status === 'error' && <div className="np-error">{s.engine.error}</div>}
      <footer className="np-foot">
        <div className="desktop-only"><Volume /></div>
        <button className={`pill${s.sleep ? ' accent' : ''}`} onClick={() => setShowSound(true)} aria-label="Sound and sleep timer">
          <Icon name={s.sleep ? 'clock' : 'eq'} size={18} /> Sound
        </button>
        {!isRadioOrPodcast(t) && !isMixcloudTrack(t) && <button className={`pill${panel === 'lyrics' ? ' on' : ''}`} onClick={() => setPanel((p) => (p === 'lyrics' ? 'cover' : 'lyrics'))} aria-pressed={panel === 'lyrics'}>
          <Icon name="mic" size={18} /> Lyrics
        </button>}
        {canVisual && <button className={`pill${panel === 'visual' ? ' on' : ''}`} onClick={() => setPanel((p) => (p === 'visual' ? 'cover' : 'visual'))} aria-pressed={panel === 'visual'} aria-label="Visualizer">
          <Icon name="wave" size={18} /><span className="np-foot-label"> Visualizer</span>
        </button>}
        <button className={`pill${showQueue ? ' on' : ''}`} onClick={() => setPanel((p) => (p === 'queue' ? 'cover' : 'queue'))} aria-pressed={showQueue}>
          <Icon name="queue" size={18} /> {`Up next${upNext > 0 ? ` · ${upNext}` : ''}`}
        </button>
      </footer>
      <Sheet open={showSound} onDismiss={closeSound} label="Sound">
        <SoundPanel track={s.current} />
      </Sheet>
    </div>
  );
}

/** Google Cast: opens Android's device list (or, while casting, the device's volume / Stop casting dialog). */
function CastButton() {
  const cast = useCastStatus(nativeCast);
  const { toast } = useAppData();
  if (!nativeCast || !cast.available) return null;
  const on = cast.state !== 'none';
  return (
    <button className={`icon-btn${on ? ' cast-on' : ''}`} onClick={() => { void nativeCast!.pick().catch((e) => toast(e instanceof Error ? e.message : String(e))); }}
      aria-label={on ? `Casting to ${cast.device ?? 'a device'}` : 'Cast to a device'}>
      <Icon name="cast" />
    </button>
  );
}

function CastBanner() {
  const cast = useCastStatus(nativeCast);
  if (cast.state === 'none') return null;
  return (
    <p className="cast-banner small">
      {cast.state === 'connecting' ? 'Connecting…' : `Playing on ${cast.device ?? 'your device'}`}
    </p>
  );
}

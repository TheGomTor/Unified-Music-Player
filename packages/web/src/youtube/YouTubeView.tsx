import { useEffect, useRef, useState, type FormEvent } from 'react';
import { formatDuration, type YouTubeVideo } from '@ump/core';
import { backend } from '../backend';
import { useAppData } from '../AppData';
import { usePlayer, usePlayerState } from '../player/PlayerContext';
import { PageHead } from '../pages/shared';
import { Icon } from '../ui/icons';
import { loadYouTubeApi, playerErrorMessage, isPerVideoError, YTState, type YTPlayer } from './iframeApi';

/** Kept outside the component so leaving and reopening the tab doesn't spend search quota again. */
const memory: { query: string; items: YouTubeVideo[]; next: string | null } = { query: '', items: [], next: null };

/**
 * YouTube Music, kept separate from the library and queue: YouTube's terms only allow playback
 * through its own visible embedded player, which must stop when the app is in the background.
 */
export function YouTubeView() {
  const yt = backend.youtube;
  const { toast } = useAppData();
  const player = usePlayer();
  const { status } = usePlayerState().engine;

  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const [query, setQuery] = useState(memory.query);
  const [items, setItems] = useState<YouTubeVideo[]>(memory.items);
  const [next, setNext] = useState<string | null>(memory.next);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState<YouTubeVideo | null>(null);
  const [playerError, setPlayerError] = useState<string | null>(null);

  const hostRef = useRef<HTMLDivElement>(null);
  const ytRef = useRef<YTPlayer | null>(null);
  const itemsRef = useRef(items);
  const currentRef = useRef(current);
  itemsRef.current = items;
  currentRef.current = current;

  useEffect(() => { yt?.hasKey().then(setHasKey); }, [yt]);
  useEffect(() => { Object.assign(memory, { query, items, next }); }, [query, items, next]);

  const search = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!yt || !query.trim()) return;
    setBusy(true); setError(null);
    try { const p = await yt.search(query); setItems(p.items); setNext(p.nextPageToken); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  };

  const more = async () => {
    if (!yt || !next) return;
    setBusy(true);
    try { const p = await yt.search(query, next); setItems((x) => [...x, ...p.items.filter((i) => !x.some((y) => y.videoId === i.videoId))]); setNext(p.nextPageToken); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  };

  const playNextAfter = (v: YouTubeVideo | null) => {
    const list = itemsRef.current;
    const i = v ? list.findIndex((x) => x.videoId === v.videoId) : -1;
    if (i >= 0 && i + 1 < list.length) play(list[i + 1]);
  };

  const play = async (v: YouTubeVideo) => {
    setCurrent(v); setPlayerError(null);
    player.pause(); // never two things playing at once
    try {
      if (ytRef.current) { ytRef.current.loadVideoById(v.videoId); return; }
      const YT = await loadYouTubeApi();
      if (!hostRef.current) return;
      ytRef.current = new YT.Player(hostRef.current, {
        videoId: v.videoId, width: '100%', height: '100%',
        playerVars: { autoplay: 1, playsinline: 1, rel: 0, origin: location.origin, widget_referrer: location.origin },
        events: {
          onStateChange: (e) => {
            if (e.data === YTState.PLAYING) player.pause();
            if (e.data === YTState.ENDED) playNextAfter(currentRef.current);
          },
          onError: (e) => {
            const msg = playerErrorMessage(e.data);
            setPlayerError(msg);
            if (isPerVideoError(e.data)) { toast(`Skipped: ${msg}`); playNextAfter(currentRef.current); }
          },
        },
      });
    } catch (err) { setPlayerError((err as Error).message); }
  };

  // Our own player started (e.g. from the now-playing bar): pause YouTube.
  useEffect(() => {
    if ((status === 'playing' || status === 'loading') && ytRef.current?.getPlayerState() === YTState.PLAYING) ytRef.current.pauseVideo();
  }, [status]);

  // YouTube's terms: embedded playback must not continue in the background.
  useEffect(() => {
    const onVis = () => { if (document.visibilityState === 'hidden') ytRef.current?.pauseVideo(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { document.removeEventListener('visibilitychange', onVis); ytRef.current?.destroy(); ytRef.current = null; };
  }, []);

  if (!yt) {
    return <div className="page"><PageHead title="YouTube Music" /><div className="empty">YouTube Music is available in the Android app.</div></div>;
  }

  return (
    <div className="page youtube">
      <PageHead title="YouTube Music" />
      <header>
        {hasKey === false && (
          <div className="notice">Add your YouTube API key in <a href="#/settings">⚙ Settings</a> to search YouTube Music.</div>
        )}
        <form className="search-box" onSubmit={search} role="search">
          <Icon name="search" size={20} />
          <input type="search" placeholder="Search YouTube Music" value={query} onChange={(e) => setQuery(e.target.value)} disabled={!hasKey} enterKeyHint="search" aria-label="Search YouTube Music" />
          <button className="pill small accent" type="submit" disabled={!hasKey || busy || !query.trim()}>{busy ? 'Searching…' : 'Search'}</button>
        </form>
        {error && <div className="notice error">{error}</div>}
      </header>

      <div className={`yt-stage ${current ? 'on' : ''}`}>
        <div className="yt-frame"><div ref={hostRef} /></div>
        {current && (
          <div className="yt-now">
            <div className="strong">{current.title}</div>
            <div className="muted small">{current.artist}</div>
            {playerError && <div className="notice error">{playerError}</div>}
          </div>
        )}
      </div>

      {items.length === 0 && !busy && hasKey && <div className="empty">Search YouTube Music. Songs play here in YouTube's player and stop when you leave the app.</div>}
      <ul className="yt-results">
        {items.map((v) => (
          <li key={v.videoId}>
            <button className={`yt-row ${current?.videoId === v.videoId ? 'on' : ''}`} onClick={() => play(v)} title={`Play ${v.title}`}>
              {v.thumbnailUrl ? <img src={v.thumbnailUrl} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="yt-thumb" />}
              <span className="title-stack"><span className="t-title">{v.title}</span><span className="t-artist">{v.artist}</span></span>
              <span className="yt-dur muted small">{v.durationSec ? formatDuration(v.durationSec) : ''}</span>
            </button>
          </li>
        ))}
      </ul>
      {next && <div className="more"><button className="pill" onClick={more} disabled={busy}>{busy ? 'Loading…' : 'Load more'}</button></div>}
    </div>
  );
}

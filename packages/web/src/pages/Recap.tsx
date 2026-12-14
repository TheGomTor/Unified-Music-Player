import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { formatListeningTime, type YearRecap } from '@ump/core';
import { backend } from '../backend';
import { usePlayer } from '../player/PlayerContext';
import { Artwork } from '../components/common';
import { Icon } from '../ui/icons';
import { goBack, href } from '../ui/router';
import { plural } from './shared';
import { logError } from '../log/errorLog';

const SLIDE_MS = 7000;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDate = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

interface Slide { key: string; hue: number; body: ReactNode }

/** #/recap/<year>: "Your <year> in music", story style (tap right/left, moves on by itself). */
export function RecapPage({ year }: { year: number }) {
  const player = usePlayer();
  const [r, setR] = useState<YearRecap | null | undefined>(undefined);
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    let live = true;
    backend.yearRecap(year).then((x) => { if (live) setR(x); }, (e) => { logError('app', `Couldn't load the ${year} recap: ${(e as Error).message}`); if (live) setR(null); });
    return () => { live = false; };
  }, [year]);

  const slides = useMemo<Slide[]>(() => {
    if (!r) return [];
    const minutes = Math.round(r.seconds / 60);
    const out: Slide[] = [
      { key: 'intro', hue: 330, body: <><div className="recap-kicker">Tunebridge</div><h1 className="recap-big">Your {r.year} in music</h1><p>Tap to start</p></> },
      { key: 'time', hue: 18, body: <><p>This year you listened for</p><div className="recap-huge">{minutes.toLocaleString()}</div><p className="recap-big">minutes</p><p className="recap-dim">That's {formatListeningTime(r.seconds)}: {plural(r.plays, 'play')} of {plural(r.songs, 'song')} by {plural(r.artists, 'artist')}.</p></> },
    ];
    if (r.topArtists[0]) out.push({ key: 'artist', hue: 280, body: <>
      <p>Your top artist was</p>
      <Artwork track={r.topArtists[0].track} size={150} className="round recap-art" />
      <h1 className="recap-big">{r.topArtists[0].name}</h1>
      <p className="recap-dim">{plural(r.topArtists[0].plays, 'play')} · {formatListeningTime(r.topArtists[0].seconds)}</p>
      <TopList items={r.topArtists.slice(1).map((a) => ({ key: a.name, title: a.name, sub: plural(a.plays, 'play') }))} start={2} />
    </> });
    if (r.topSongs.length) out.push({ key: 'songs', hue: 200, body: <>
      <p>Your top songs</p>
      <TopList items={r.topSongs.map((s) => ({ key: s.trackId, title: s.title, sub: `${s.artist} · ${plural(s.plays, 'play')}`, art: s.track }))} />
    </> });
    if (r.topAlbums.length) out.push({ key: 'albums', hue: 150, body: <>
      <p>Your top albums</p>
      <TopList items={r.topAlbums.map((a) => ({ key: `${a.album}/${a.artist}`, title: a.album, sub: `${a.artist} · ${plural(a.plays, 'play')}`, art: a.track }))} />
    </> });
    if (r.topGenre) out.push({ key: 'genre', hue: 45, body: <><p>Your top genre</p><h1 className="recap-huge recap-word">{r.topGenre.name}</h1><p className="recap-dim">{plural(r.topGenre.plays, 'play')} · {formatListeningTime(r.topGenre.seconds)}</p></> });
    if (r.busiestDay) out.push({ key: 'day', hue: 0, body: <>
      <p>Your biggest day of music was</p>
      <h1 className="recap-big">{longDate(r.busiestDay.date)}</h1>
      <p className="recap-dim">{formatListeningTime(r.busiestDay.seconds)} · {plural(r.busiestDay.plays, 'play')}</p>
      {r.topMonth && <p>And your busiest month: <strong>{MONTHS[r.topMonth.month]}</strong> ({formatListeningTime(r.topMonth.seconds)})</p>}
    </> });
    if (r.newArtists && r.newArtists.count > 0) out.push({ key: 'new', hue: 170, body: <>
      <p>You found</p><div className="recap-huge">{r.newArtists.count}</div><p className="recap-big">new {r.newArtists.count === 1 ? 'artist' : 'artists'}</p>
      <TopList items={r.newArtists.top.map((a) => ({ key: a.name, title: a.name, sub: plural(a.plays, 'play') }))} />
    </> });
    const topTracks = r.topSongs.map((s) => s.track).filter((t): t is NonNullable<typeof t> => !!t);
    out.push({ key: 'end', hue: 330, body: <>
      <h1 className="recap-big">That was your {r.year}</h1>
      <div className="recap-summary">
        <div><div className="recap-num">{minutes.toLocaleString()}</div><div className="recap-dim">minutes</div></div>
        <div><div className="recap-num">{r.songs.toLocaleString()}</div><div className="recap-dim">songs</div></div>
        <div><div className="recap-num">{r.artists.toLocaleString()}</div><div className="recap-dim">artists</div></div>
      </div>
      {r.topArtists[0] && <p>Top artist: <strong>{r.topArtists[0].name}</strong></p>}
      {r.topSongs[0] && <p>Top song: <strong>{r.topSongs[0].title}</strong></p>}
      {topTracks.length > 0 && <button className="pill accent" onClick={(e) => { e.stopPropagation(); player.playTracks(topTracks, 0); }}><Icon name="play" size={16} /> Play your top songs</button>}
    </> });
    return out;
  }, [r, player]);

  const last = slides.length - 1;
  useEffect(() => {
    if (paused || i >= last || !slides.length) return;
    const t = setTimeout(() => setI((x) => Math.min(last, x + 1)), SLIDE_MS);
    return () => clearTimeout(t);
  }, [i, last, paused, slides.length]);

  const close = () => goBack(href.stats());

  if (r === undefined) return <div className="recap" style={{ ['--hue' as string]: 330 }}><div className="recap-slide"><p>Loading…</p></div></div>;
  if (r === null) return (
    <div className="recap" style={{ ['--hue' as string]: 330 }}>
      <button className="icon-btn recap-close" onClick={close} aria-label="Close"><Icon name="close" /></button>
      <div className="recap-slide"><h1 className="recap-big">No music played in {year}</h1><p className="recap-dim">Plays count once you've heard half a song or 4 minutes.</p></div>
    </div>
  );

  const s = slides[Math.min(i, last)];
  return (
    <div className="recap" style={{ ['--hue' as string]: s.hue }}
      onPointerDown={() => setPaused(true)} onPointerUp={() => setPaused(false)} onPointerCancel={() => setPaused(false)}
      onClick={(e) => {
        const x = e.clientX / window.innerWidth;
        setI((v) => (x < 0.33 ? Math.max(0, v - 1) : Math.min(last, v + 1)));
      }}>
      <div className="recap-progress">
        {slides.map((sl, n) => <span key={sl.key} className={n < i ? 'done' : n === i ? `now${paused ? ' paused' : ''}` : ''} style={n === i ? { animationDuration: `${SLIDE_MS}ms` } : undefined} />)}
      </div>
      <button className="icon-btn recap-close" onClick={(e) => { e.stopPropagation(); close(); }} aria-label="Close"><Icon name="close" /></button>
      <div className="recap-slide" key={s.key}>{s.body}</div>
    </div>
  );
}

function TopList({ items, start = 1 }: { items: { key: string; title: string; sub: string; art?: Parameters<typeof Artwork>[0]['track'] }[]; start?: number }) {
  if (!items.length) return null;
  return (
    <ol className="recap-list">
      {items.map((x, n) => (
        <li key={x.key}>
          <span className="recap-rank">{n + start}</span>
          {x.art !== undefined && <Artwork track={x.art} size={44} />}
          <span className="grow"><span className="strong ellipsis">{x.title}</span><span className="recap-dim small ellipsis">{x.sub}</span></span>
        </li>
      ))}
    </ol>
  );
}

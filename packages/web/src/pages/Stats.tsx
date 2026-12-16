import { useEffect, useState } from 'react';
import { formatListeningTime, STATS_PERIOD_LABEL, STATS_PERIODS, type ListeningStats, type StatsPeriod } from '@ump/core';
import { backend } from '../backend';
import { useAppData } from '../AppData';
import { usePlayer } from '../player/PlayerContext';
import { Artwork } from '../components/common';
import { href } from '../ui/router';
import { PageHead, plural } from './shared';
import { logError } from '../log/errorLog';
import { ErrorNotice } from '../components/ErrorNotice';

const PERIOD_KEY = 'ump.statsPeriod.v1';

/**
 * #/stats: top songs, artists, albums and genres plus listening time, from the app's own listening history
 * (plays counted by the Last.fm rule), with a link to each year's recap.
 */
export function StatsPage() {
  const player = usePlayer();
  const { libraryVersion } = useAppData();
  const [period, setPeriod] = useState<StatsPeriod>(() => {
    const p = localStorage.getItem(PERIOD_KEY);
    return (STATS_PERIODS as string[]).includes(p ?? '') ? (p as StatsPeriod) : 'month';
  });
  const [s, setS] = useState<ListeningStats | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    localStorage.setItem(PERIOD_KEY, period);
    backend.listeningStats(period).then((r) => { if (live) { setS(r); setError(null); } }, (e) => {
      if (!live) return;
      setError((e as Error).message);
      logError('app', `Couldn't load listening stats: ${(e as Error).message}`);
    });
    return () => { live = false; };
  }, [period, libraryVersion]);

  const topTracks = (s?.topSongs ?? []).map((x) => x.track).filter((t): t is NonNullable<typeof t> => !!t);

  return (
    <div className="page stats">
      <PageHead back={href.library()} title="Your stats" />
      <div className="chips tabs" role="tablist">
        {STATS_PERIODS.map((p) => (
          <button key={p} role="tab" aria-selected={period === p} className={`chip${period === p ? ' on' : ''}`} onClick={() => setPeriod(p)}>{STATS_PERIOD_LABEL[p]}</button>
        ))}
      </div>
      {error && <ErrorNotice message={error} />}
      {s && s.years.length > 0 && (
        <div className="recap-links">
          {s.years.map((y) => (
            <a key={y} className="recap-link" href={href.recap(y)}>
              <span className="recap-link-year">{y}</span>
              <span>Your {y} in music</span>
            </a>
          ))}
        </div>
      )}
      {s && (s.plays === 0 ? (
        <div className="empty">
          <p className="strong">Nothing played {period === 'all' ? 'yet' : 'in this time'}.</p>
          <p className="muted small">A song counts once you've heard half of it or 4 minutes. Plays from before this version aren't in your history.</p>
        </div>
      ) : (
        <>
          <div className="stat-tiles">
            <div className="stat-tile"><div className="stat-num">{formatListeningTime(s.seconds)}</div><div className="muted small">listened</div></div>
            <div className="stat-tile"><div className="stat-num">{s.plays.toLocaleString()}</div><div className="muted small">{s.plays === 1 ? 'play' : 'plays'}</div></div>
            <div className="stat-tile"><div className="stat-num">{s.songs.toLocaleString()}</div><div className="muted small">{s.songs === 1 ? 'song' : 'songs'}</div></div>
            <div className="stat-tile"><div className="stat-num">{s.artists.toLocaleString()}</div><div className="muted small">{s.artists === 1 ? 'artist' : 'artists'}</div></div>
          </div>

          <section className="stat-section">
            <div className="stat-head"><h2>Top songs</h2>{topTracks.length > 0 && <button className="pill" onClick={() => player.playTracks(topTracks, 0)}>Play</button>}</div>
            <ol className="stat-list">
              {s.topSongs.map((x, i) => (
                <li key={x.trackId}>
                  <button className="stat-row" disabled={!x.track} onClick={() => x.track && player.playTracks(topTracks, Math.max(0, topTracks.indexOf(x.track)))}>
                    <span className="stat-rank">{i + 1}</span>
                    <Artwork track={x.track} size={44} />
                    <span className="grow"><span className="strong ellipsis">{x.title}</span><span className="muted small ellipsis">{x.artist}</span></span>
                    <span className="muted small">{plural(x.plays, 'play')}</span>
                  </button>
                </li>
              ))}
            </ol>
          </section>

          <section className="stat-section">
            <h2>Top artists</h2>
            <ol className="stat-list">
              {s.topArtists.map((x, i) => (
                <li key={x.name}>
                  <a className="stat-row" href={href.artist(x.name)}>
                    <span className="stat-rank">{i + 1}</span>
                    <Artwork track={x.track} size={44} className="round" />
                    <span className="grow"><span className="strong ellipsis">{x.name}</span><span className="muted small">{formatListeningTime(x.seconds)}</span></span>
                    <span className="muted small">{plural(x.plays, 'play')}</span>
                  </a>
                </li>
              ))}
            </ol>
          </section>

          {s.topAlbums.length > 0 && <section className="stat-section">
            <h2>Top albums</h2>
            <ol className="stat-list">
              {s.topAlbums.map((x, i) => (
                <li key={`${x.album}\u0000${x.artist}`}>
                  <a className="stat-row" href={href.album(x.artist, x.album)}>
                    <span className="stat-rank">{i + 1}</span>
                    <Artwork track={x.track} size={44} />
                    <span className="grow"><span className="strong ellipsis">{x.album}</span><span className="muted small ellipsis">{x.artist}</span></span>
                    <span className="muted small">{plural(x.plays, 'play')}</span>
                  </a>
                </li>
              ))}
            </ol>
          </section>}

          {s.topGenres.length > 0 && <section className="stat-section">
            <h2>Top genres</h2>
            <div className="genre-bars">
              {s.topGenres.map((g) => (
                <a key={g.name} className="genre-bar" href={href.genre(g.name)}>
                  <span className="genre-bar-fill" style={{ width: `${Math.max(6, (g.plays / s.topGenres[0].plays) * 100)}%` }} />
                  <span className="genre-bar-name">{g.name}</span>
                  <span className="muted small">{plural(g.plays, 'play')}</span>
                </a>
              ))}
            </div>
          </section>}
        </>
      ))}
    </div>
  );
}

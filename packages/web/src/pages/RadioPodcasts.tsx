import { useEffect, useRef, useState } from 'react';
import { episodeToTrack, formatDuration, RADIO_GENRES, type Episode, type PodcastShow, type RadioCountry, type Station } from '@ump/core';
import { Icon } from '../ui/icons';
import { href, go } from '../ui/router';
import { PageHead } from './shared';
import { usePlayer, usePlayerState } from '../player/PlayerContext';
import { useAppData } from '../AppData';
import { useTrackMenu } from '../ui/TrackMenu';
import { Eq } from '../components/TrackList';
import { logWarn } from '../log/errorLog';
import { fetchFeed, homeCountry, radioCountries, searchPodcasts, searchStations } from '../radio/api';
import {
  clearNew, episodeProgress, episodesOf, follow, isFavourite, isFollowing, playEpisode, playStation, refreshFollowed,
  setEpisodePlayed, storeEpisodes, toggleFavourite, unfollow, useRadioStore,
} from '../radio/store';

const COUNTRY_KEY = 'ump.radioCountry.v1';
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A cover from another site, with an icon when there's none or it fails to load. */
function Cover({ src, icon, size = 48, round = false }: { src: string | null | undefined; icon: 'radio' | 'mic'; size?: number; round?: boolean }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  return (
    <span className={`rp-cover${round ? ' round' : ''}`} style={{ width: size, height: size }}>
      {src && !failed ? <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} /> : <Icon name={icon} size={Math.round(size * 0.45)} />}
    </span>
  );
}

function SearchBox({ placeholder, onSearch, busy }: { placeholder: string; onSearch: (q: string) => void; busy?: boolean }) {
  const [q, setQ] = useState('');
  const input = useRef<HTMLInputElement>(null);
  return (
    <form className="search-box" role="search" onSubmit={(e) => { e.preventDefault(); onSearch(q.trim()); input.current?.blur(); }}>
      <Icon name="search" size={20} className={busy ? 'spin' : ''} />
      <input ref={input} type="search" placeholder={placeholder} value={q} onChange={(e) => setQ(e.target.value)}
        aria-label={placeholder} enterKeyHint="search" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
      {q && <button type="button" className="icon-btn" aria-label="Clear search" onClick={() => { setQ(''); onSearch(''); input.current?.focus(); }}><Icon name="close" size={18} /></button>}
    </form>
  );
}

export function RadioPodcastsPage({ tab }: { tab: 'radio' | 'podcasts' }) {
  const setTab = (t: 'radio' | 'podcasts') => { history.replaceState(null, '', href.radio(t)); dispatchEvent(new HashChangeEvent('hashchange')); };
  return (
    <div className="page radio-page">
      <PageHead brand title="Radio & Podcasts" />
      <div className="chips tabs" role="tablist">
        {(['radio', 'podcasts'] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={`chip${tab === t ? ' on' : ''}`} onClick={() => setTab(t)}>{t === 'radio' ? 'Radio' : 'Podcasts'}</button>
        ))}
      </div>
      {tab === 'radio' ? <RadioTab /> : <PodcastsTab />}
    </div>
  );
}

// ---------- radio ----------

type StationFilter = { kind: 'country'; code: string } | { kind: 'genre'; tag: string } | { kind: 'search'; name: string };

function RadioTab() {
  const { radio } = useRadioStore();
  const [countries, setCountries] = useState<RadioCountry[]>([]);
  const [country, setCountry] = useState(() => localStorage.getItem(COUNTRY_KEY) || homeCountry());
  const [filter, setFilter] = useState<StationFilter>(() => ({ kind: 'country', code: localStorage.getItem(COUNTRY_KEY) || homeCountry() }));
  const [stations, setStations] = useState<Station[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { radioCountries().then(setCountries).catch(() => {}); }, []);
  useEffect(() => {
    let live = true;
    setBusy(true); setError(null);
    const q = filter.kind === 'search' ? { name: filter.name } : filter.kind === 'genre' ? { tag: filter.tag, countryCode: country || undefined } : { countryCode: filter.code || undefined };
    searchStations(q)
      .then((s) => { if (live) setStations(s); })
      .catch((e) => { if (!live) return; setStations([]); setError(`Couldn't load stations: ${errText(e)}`); logWarn('radio', `Couldn't load stations: ${errText(e)}`); })
      .finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [JSON.stringify(filter), country]);

  const pickCountry = (code: string) => { setCountry(code); localStorage.setItem(COUNTRY_KEY, code); setFilter({ kind: 'country', code }); };
  const countryName = countries.find((c) => c.code === country)?.name ?? country;
  const heading = filter.kind === 'search' ? `Stations matching "${filter.name}"` : filter.kind === 'genre' ? `${filter.tag[0].toUpperCase()}${filter.tag.slice(1)}${country ? ` in ${countryName}` : ''}` : country ? `Popular in ${countryName}` : 'Popular stations';

  return (
    <>
      <SearchBox placeholder="Search stations" busy={busy && filter.kind === 'search'} onSearch={(name) => setFilter(name ? { kind: 'search', name } : { kind: 'country', code: country })} />
      {radio.favourites.length > 0 && (
        <section className="rp-section">
          <h2>Your stations</h2>
          <div className="rp-list">{radio.favourites.map((s) => <StationRow key={s.uuid} s={s} />)}</div>
        </section>
      )}
      {radio.recent.filter((s) => !isFavourite(s.uuid)).length > 0 && (
        <section className="rp-section">
          <h2>Recently played</h2>
          <div className="rp-list">{radio.recent.filter((s) => !isFavourite(s.uuid)).slice(0, 5).map((s) => <StationRow key={s.uuid} s={s} />)}</div>
        </section>
      )}
      <section className="rp-section">
        <div className="rp-browse">
          <label className="rp-country">
            <Icon name="radio" size={16} />
            <select value={country} onChange={(e) => pickCountry(e.target.value)} aria-label="Country">
              <option value="">All countries</option>
              {country && !countries.some((c) => c.code === country) && <option value={country}>{country}</option>}
              {countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
            </select>
          </label>
        </div>
        <div className="chips">
          <button className={`chip${filter.kind === 'country' ? ' on' : ''}`} onClick={() => setFilter({ kind: 'country', code: country })}>Popular</button>
          {RADIO_GENRES.map((g) => (
            <button key={g} className={`chip${filter.kind === 'genre' && filter.tag === g ? ' on' : ''}`} onClick={() => setFilter({ kind: 'genre', tag: g })}>{g[0].toUpperCase() + g.slice(1)}</button>
          ))}
        </div>
        <h2>{heading}</h2>
        {error && <p className="muted">{error}</p>}
        {stations === null ? <p className="muted">Loading stations…</p>
          : stations.length === 0 && !error ? <p className="muted">No stations found.</p>
          : <div className="rp-list">{stations.map((s) => <StationRow key={s.uuid} s={s} />)}</div>}
        <p className="muted small">Stations from radio-browser.info, a free community list.</p>
      </section>
    </>
  );
}

function StationRow({ s }: { s: Station }) {
  const player = usePlayer();
  const { current, engine } = usePlayerState();
  const { toast } = useAppData();
  useRadioStore();
  const fav = isFavourite(s.uuid);
  const active = current?.id === `radio:${s.uuid}`;
  const sub = [s.country, s.tags.slice(0, 3).join(', '), s.bitrate ? `${s.bitrate} kbps` : ''].filter(Boolean).join(' · ');
  return (
    <div className={`trow rp-row${active ? ' active' : ''}`} tabIndex={0} role="button" aria-label={`Play ${s.name}`}
      onClick={() => playStation(player, s)} onKeyDown={(e) => { if (e.key === 'Enter') playStation(player, s); }}>
      <span className="trow-art"><Cover src={s.favicon} icon="radio" />{active && engine.status === 'playing' && <span className="trow-eq"><Eq /></span>}</span>
      <span className="trow-text"><span className="trow-title">{s.name}</span><span className="trow-sub">{sub || 'Internet radio'}</span></span>
      <button className="icon-btn" aria-label={fav ? `Remove ${s.name} from your stations` : `Add ${s.name} to your stations`} aria-pressed={fav}
        onClick={(e) => { e.stopPropagation(); toast(toggleFavourite(s) ? `Added "${s.name}" to your stations` : `Removed "${s.name}" from your stations`); }}>
        <Icon name={fav ? 'starFill' : 'star'} size={20} />
      </button>
    </div>
  );
}

// ---------- podcasts ----------

function PodcastsTab() {
  const { podcasts, newEpisodes } = useRadioStore();
  const [results, setResults] = useState<PodcastShow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const search = (q: string) => {
    if (!q) { setResults(null); setError(null); return; }
    setBusy(true); setError(null);
    searchPodcasts(q).then(setResults)
      .catch((e) => { setResults([]); setError(`Couldn't search podcasts: ${errText(e)}`); logWarn('podcasts', `Couldn't search podcasts: ${errText(e)}`); })
      .finally(() => setBusy(false));
  };

  return (
    <>
      <SearchBox placeholder="Search podcasts" busy={busy} onSearch={search} />
      {results !== null ? (
        <section className="rp-section">
          <h2>Podcasts</h2>
          {error && <p className="muted">{error}</p>}
          {results.length === 0 && !error && <p className="muted">{busy ? 'Searching…' : 'No podcasts found.'}</p>}
          <div className="rp-list">{results.map((p) => <ShowRow key={p.feedUrl} show={p} />)}</div>
          <p className="muted small">Search by Apple's podcast directory.</p>
        </section>
      ) : (
        <>
          {newEpisodes.length > 0 && (
            <section className="rp-section">
              <div className="shelf-head"><h2>New episodes</h2><button className="pill" onClick={() => clearNew()}>Mark all as seen</button></div>
              <div className="rp-list">{newEpisodes.slice(0, 30).map((e) => <EpisodeRow key={e.id} e={e} showName />)}</div>
            </section>
          )}
          <section className="rp-section">
            <div className="shelf-head">
              <h2>Following</h2>
              {podcasts.follows.length > 0 && (
                <button className="icon-btn" aria-label="Check for new episodes" disabled={checking}
                  onClick={() => { setChecking(true); refreshFollowed(true).finally(() => setChecking(false)); }}>
                  <Icon name="refresh" className={checking ? 'spin' : ''} />
                </button>
              )}
            </div>
            {podcasts.follows.length === 0
              ? <p className="muted">Search for a podcast and tap Follow. New episodes show here, and are checked each time the app starts.</p>
              : <div className="rp-list">{podcasts.follows.map((p) => <ShowRow key={p.feedUrl} show={p} />)}</div>}
          </section>
        </>
      )}
    </>
  );
}

function ShowRow({ show }: { show: PodcastShow }) {
  useRadioStore();
  const following = isFollowing(show.feedUrl);
  return (
    <a className="trow rp-row" href={href.podcast(show.feedUrl)} onClick={(e) => { e.preventDefault(); pendingShow = show; go(href.podcast(show.feedUrl)); }}>
      <span className="trow-art"><Cover src={show.artworkUrl} icon="mic" /></span>
      <span className="trow-text"><span className="trow-title">{show.title}</span><span className="trow-sub">{show.author || 'Podcast'}</span></span>
      {following && <Icon name="check" size={18} className="muted" />}
      <Icon name="chevronRight" size={20} className="muted" />
    </a>
  );
}

/** The show tapped in search results, so its page can show the name and cover while the feed loads. */
let pendingShow: PodcastShow | null = null;

function progressText(e: Episode): string {
  const p = episodeProgress(e.id);
  const date = e.published ? new Date(e.published).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: new Date(e.published).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }) : '';
  const length = e.durationSec ?? (p?.dur || null);
  let state = length ? formatDuration(length) : '';
  if (p?.played) state = 'Played';
  else if (p && p.pos > 5 && length) state = `${Math.max(1, Math.round((length - p.pos) / 60))} min left`;
  return [date, state].filter(Boolean).join(' · ');
}

function EpisodeRow({ e, showName = false }: { e: Episode; showName?: boolean }) {
  const player = usePlayer();
  const { current, engine } = usePlayerState();
  const openMenu = useTrackMenu();
  const active = current?.id === e.id;
  const p = episodeProgress(e.id);
  const played = Boolean(p?.played);
  return (
    <div className={`trow rp-row${active ? ' active' : ''}${played ? ' rp-played' : ''}`} tabIndex={0} role="button" aria-label={`Play ${e.title}`}
      onClick={() => playEpisode(player, e)} onKeyDown={(ev) => { if (ev.key === 'Enter') playEpisode(player, e); }}>
      <span className="trow-art"><Cover src={e.artworkUrl} icon="mic" />{active && engine.status === 'playing' && <span className="trow-eq"><Eq /></span>}</span>
      <span className="trow-text">
        <span className="trow-title">{e.title}</span>
        <span className="trow-sub">{showName ? `${e.show} · ` : ''}{progressText(e)}</span>
        {p && !played && p.pos > 5 && (e.durationSec || p.dur) ? <span className="rp-progress"><i style={{ width: `${Math.min(100, (p.pos / (e.durationSec || p.dur)) * 100)}%` }} /></span> : null}
      </span>
      <button className="icon-btn trow-more" aria-label="More actions" onClick={(ev) => {
        ev.stopPropagation();
        openMenu({ tracks: [episodeToTrack(e)], extra: [{ label: played ? 'Mark as not played' : 'Mark as played', icon: 'check', run: () => setEpisodePlayed(e.id, !played) }] });
      }}><Icon name="more" /></button>
    </div>
  );
}

export function PodcastPage({ feed }: { feed: string }) {
  useRadioStore();
  const known = pendingShow?.feedUrl === feed ? pendingShow : null;
  const [show, setShow] = useState<PodcastShow | null>(known);
  const [episodes, setEpisodes] = useState<Episode[]>(() => episodesOf(feed));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { toast } = useAppData();
  const following = isFollowing(feed);

  useEffect(() => {
    let live = true;
    setLoading(true); setError(null);
    fetchFeed(feed)
      .then((r) => { if (!live) return; setShow(r.show); setEpisodes(r.episodes); storeEpisodes(r.show, r.episodes); })
      .catch((e) => { if (!live) return; setError(`Couldn't load this podcast: ${errText(e)}`); logWarn('podcasts', `Couldn't load ${feed}: ${errText(e)}`); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [feed]);

  const title = show?.title ?? 'Podcast';
  return (
    <div className="page podcast-page">
      <PageHead back={href.radio('podcasts')} />
      <header className="rp-show">
        <Cover src={show?.artworkUrl} icon="mic" size={132} />
        <div className="rp-show-text">
          <h1>{title}</h1>
          {show?.author && <p className="muted">{show.author}</p>}
          <div className="rp-show-actions">
            <button className={`pill${following ? '' : ' accent'}`} disabled={!show} onClick={() => {
              if (!show) return;
              if (following) { unfollow(feed); toast(`Stopped following "${title}"`); }
              else { follow(show, episodes); toast(`Following "${title}"`); }
            }}>
              <Icon name={following ? 'check' : 'plus'} size={16} /> {following ? 'Following' : 'Follow'}
            </button>
          </div>
        </div>
      </header>
      {error && <p className="muted">{error}</p>}
      {loading && episodes.length === 0 && <p className="muted">Loading episodes…</p>}
      {!loading && !error && episodes.length === 0 && <p className="muted">This podcast has no episodes to play.</p>}
      <div className="rp-list">{episodes.map((e) => <EpisodeRow key={e.id} e={e} />)}</div>
    </div>
  );
}

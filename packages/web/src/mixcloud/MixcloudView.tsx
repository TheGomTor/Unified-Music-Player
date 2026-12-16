import { useEffect, useState, type FormEvent } from 'react';
import type { MixcloudUser, Track } from '@ump/core';
import { backend } from '../backend';
import { usePlayer } from '../player/PlayerContext';
import { PageHead, PlayRow, plural } from '../pages/shared';
import { TrackList } from '../components/TrackList';
import { Icon } from '../ui/icons';
import { go, href } from '../ui/router';
import { logError } from '../log/errorLog';
import { ErrorNotice } from '../components/ErrorNotice';

type Kind = 'mixes' | 'djs';
interface Results<T> { query: string; items: T[]; next: number | null }

/** Kept outside the component so leaving and coming back shows the same results. */
const memory = {
  query: '', kind: 'mixes' as Kind,
  mixes: { query: '', items: [], next: null } as Results<Track>,
  djs: { query: '', items: [], next: null } as Results<MixcloudUser>,
};

/** Open the Mixcloud page on results found elsewhere (the Search page) without searching again. */
export function showMixcloud(o: { query: string; kind?: Kind; mixes?: { items: Track[]; next: number | null }; djs?: { items: MixcloudUser[]; next: number | null } }) {
  memory.query = o.query;
  memory.kind = o.kind ?? 'mixes';
  if (o.mixes) memory.mixes = { query: o.query, ...o.mixes };
  if (o.djs) memory.djs = { query: o.query, ...o.djs };
}

function Cover({ url, round = false }: { url: string | null; round?: boolean }) {
  return url
    ? <img className={`art-fill sc-cover mc-cover${round ? ' round' : ''}`} src={url} alt="" loading="lazy" referrerPolicy="no-referrer" />
    : <span className={`art-fill sc-cover mc-cover${round ? ' round' : ''}`}><Icon name={round ? 'user' : 'mixcloud'} size={40} /></span>;
}

export function MixcloudDjCard({ u }: { u: MixcloudUser }) {
  return (
    <a className="card artist-card" href={href.mixcloudUser(u.username)}>
      <Cover url={u.avatarUrl} round />
      <span className="card-title ellipsis">{u.name}</span>
      <span className="card-sub ellipsis">{u.followers ? `${u.followers.toLocaleString()} followers` : `${u.mixCount} mix${u.mixCount === 1 ? '' : 'es'}`}</span>
    </a>
  );
}

/**
 * Mixcloud: DJ mixes and radio shows. Mixes play in Mixcloud's own player out of sight (the cover shows), mixed with
 * every other source; long ones start again where you stopped. Liking a mix or adding it to a playlist saves it.
 */
export function MixcloudView({ user }: { user?: string }) {
  if (!backend.mixcloud) return <div className="page"><PageHead title="Mixcloud" /><div className="empty">Mixcloud isn't available here.</div></div>;
  if (user) return <UserPage key={user} username={user} />;
  return <SearchPage />;
}

function SearchPage() {
  const mc = backend.mixcloud!;
  const player = usePlayer();
  const [query, setQuery] = useState(memory.query);
  const [kind, setKind] = useState<Kind>(memory.kind);
  const [mixes, setMixes] = useState(memory.mixes);
  const [djs, setDjs] = useState(memory.djs);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { Object.assign(memory, { query, kind, mixes, djs }); }, [query, kind, mixes, djs]);

  const run = async (k: Kind, q: string, offset = 0) => {
    if (!q.trim()) return;
    setBusy(true); setError(null);
    const add = <T,>(prev: Results<T>, items: T[], next: number | null, same: (a: T, b: T) => boolean): Results<T> =>
      ({ query: q, next, items: offset ? [...prev.items, ...items.filter((i) => !prev.items.some((x) => same(x, i)))] : items });
    try {
      if (k === 'mixes') { const p = await mc.searchMixes(q, offset); setMixes((prev) => add(prev, p.items, p.next, (a, b) => a.id === b.id)); }
      else { const p = await mc.searchUsers(q, offset); setDjs((prev) => add(prev, p.items, p.next, (a, b) => a.username === b.username)); }
    } catch (err) { logError('mixcloud', `Search failed: ${(err as Error).message}`); setError((err as Error).message); }
    finally { setBusy(false); }
  };
  const submit = (e?: FormEvent) => { e?.preventDefault(); void run(kind, query); };
  const switchKind = (k: Kind) => {
    setKind(k);
    if (query.trim() && { mixes, djs }[k].query !== query.trim()) void run(k, query.trim());
  };
  const current = { mixes, djs }[kind];
  const labels: Record<Kind, string> = { mixes: 'Mixes', djs: 'DJs & shows' };

  return (
    <div className="page mixcloud">
      <PageHead brand title="Mixcloud" />
      <form className="search-box" onSubmit={submit} role="search">
        <Icon name="search" size={20} />
        <input type="search" placeholder="Search Mixcloud" value={query} onChange={(e) => setQuery(e.target.value)} enterKeyHint="search" aria-label="Search Mixcloud" />
        <button className="pill small accent" type="submit" disabled={busy || !query.trim()}>{busy ? 'Searching…' : 'Search'}</button>
      </form>
      <div className="chips tabs" role="tablist">
        {(Object.keys(labels) as Kind[]).map((k) => (
          <button key={k} role="tab" aria-selected={kind === k} className={`chip${kind === k ? ' on' : ''}`} onClick={() => switchKind(k)}>{labels[k]}</button>
        ))}
      </div>
      {error && <ErrorNotice message={error} />}
      {current.items.length === 0 && !busy && (
        <div className="empty">
          {current.query ? `Nothing on Mixcloud for “${current.query}”.` : 'Search Mixcloud for DJ mixes and radio shows, then play them, add them to playlists, or tap ♥ to keep them.'}<br />
          <span className="muted small">Mixes play in Mixcloud's own player and pick up where you stopped. Mixcloud Select mixes are left out.</span>
        </div>
      )}
      {kind === 'mixes' && mixes.items.length > 0 && (
        <TrackList showLike items={mixes.items.map((t) => ({ key: t.id, track: t }))} onPlay={(i) => player.playTracks(mixes.items, i)} />
      )}
      {kind === 'djs' && djs.items.length > 0 && <div className="grid">{djs.items.map((u) => <MixcloudDjCard key={u.username} u={u} />)}</div>}
      {current.next != null && <div className="more"><button className="pill" onClick={() => run(kind, current.query, current.next!)} disabled={busy}>{busy ? 'Loading…' : 'Load more'}</button></div>}
    </div>
  );
}

function UserPage({ username }: { username: string }) {
  const player = usePlayer();
  const mc = backend.mixcloud!;
  const [user, setUser] = useState<MixcloudUser | null>(null);
  const [mixes, setMixes] = useState<{ items: Track[]; next: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    const fail = (e: Error) => { if (live) { setError(e.message); logError('mixcloud', `DJ ${username}: ${e.message}`); } };
    mc.user(username).then((u) => live && setUser(u), fail);
    mc.userMixes(username).then((p) => live && setMixes(p), fail);
    return () => { live = false; };
  }, [username, mc]);
  const more = async () => {
    if (!mixes?.next) return;
    setBusy(true);
    try { const p = await mc.userMixes(username, mixes.next); setMixes({ items: [...mixes.items, ...p.items.filter((t) => !mixes.items.some((x) => x.id === t.id))], next: p.next }); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const list = mixes?.items ?? [];
  return (
    <div className="page detail">
      <header className="page-head">
        <button className="icon-btn back" onClick={() => (history.length > 1 ? history.back() : go(href.mixcloud()))} aria-label="Back"><Icon name="chevronLeft" size={26} /></button>
      </header>
      <div className="detail-hero">
        <div className="detail-art round"><Cover url={user?.avatarUrl ?? null} round /></div>
        <div className="detail-text">
          <span className="eyebrow"><Icon name="mixcloud" size={13} /> Mixcloud</span>
          <h1>{user?.name ?? (error ? 'Not available' : 'Loading…')}</h1>
          <span className="muted small">{user ? [user.place, user.followers ? `${user.followers.toLocaleString()} followers` : '', plural(user.mixCount, 'upload')].filter(Boolean).join(' · ') : ' '}</span>
        </div>
      </div>
      {error && <ErrorNotice message={error} />}
      {list.length > 0 && <PlayRow tracks={list} title={user?.name ?? 'Mixcloud'} subtitle="Uploads" />}
      {mixes && (
        <section>
          <div className="shelf-head"><h2>Uploads</h2></div>
          <TrackList showLike items={list.map((t) => ({ key: t.id, track: t }))} onPlay={(i) => player.playTracks(list, i)} empty="No uploads that can be played here." />
        </section>
      )}
      {mixes?.next != null && <div className="more"><button className="pill" onClick={() => void more()} disabled={busy}>{busy ? 'Loading…' : 'Load more'}</button></div>}
    </div>
  );
}

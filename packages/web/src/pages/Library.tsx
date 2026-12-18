import { useEffect, useState } from 'react';
import { TRACK_SORTS, cleanTrackSort, type TrackSort } from '@ump/core';
import type { Track } from '@ump/core';
import { backend, type SourceFilter } from '../backend';
import { useAppData } from '../AppData';
import { usePlayer } from '../player/PlayerContext';
import { AlbumCard, LinkRow, PlaylistTile, SOURCE_NAME } from '../components/Cards';
import { SmartEditor } from '../components/SmartEditor';
import { useImportM3U } from '../components/M3u';
import { TrackList } from '../components/TrackList';
import { RemovedList } from '../components/RemovedList';
import { Artwork, useDebounced } from '../components/common';
import { Icon } from '../ui/icons';
import { go, href, type LibraryTab } from '../ui/router';
import { PageHead, PlayRow, allTracks, plural, useLoad } from './shared';
import { LikedTab } from './Liked';
import { GenresTab, YearsTab } from './Browse';
import { FoldersTab } from './Folders';
import { SelectBar, useSelection } from '../components/Select';
import { useRemoveFromLibrary } from '../components/RemoveSongs';
import { BatchEditSheet } from '../components/BatchEdit';
import { ErrorNotice } from '../components/ErrorNotice';
import { JoinSheet } from '../components/SharedPlaylist';

const TAB_LABEL: Record<LibraryTab, string> = { playlists: 'Playlists', liked: 'Liked', albums: 'Albums', artists: 'Artists', genres: 'Genres', years: 'Years', folders: 'Folders', songs: 'Songs', removed: 'Removed' };
const SOURCE_LABEL: Record<SourceFilter, string> = { all: 'All', local: backendLocalLabel(), streaming: 'Streaming' };
function backendLocalLabel() { return backend.kind === 'device' ? 'On this phone' : 'Local files'; }

export function Library({ tab: routeTab }: { tab: LibraryTab | null }) {
  const { libraryVersion, refresh, startRefresh } = useAppData();
  const tab: LibraryTab = routeTab ?? ((localStorage.getItem('ump.libtab') as LibraryTab) || 'albums');
  const [source, setSource] = useState<SourceFilter>(() => (localStorage.getItem('ump.source') as SourceFilter) || 'all');
  const [filter, setFilter] = useState('');
  const q = useDebounced(filter.trim(), 200);
  const [removedCount, setRemovedCount] = useState(0);
  useEffect(() => { localStorage.setItem('ump.libtab', tab); setFilter(''); }, [tab]);
  useEffect(() => { localStorage.setItem('ump.source', source); }, [source]);
  useEffect(() => { backend.removedTracks().then((r) => setRemovedCount(r.tracks.length)).catch(() => {}); }, [libraryVersion]);
  const tabs: LibraryTab[] = ['playlists', 'liked', 'albums', 'artists', 'genres', 'years', 'folders', 'songs', ...(removedCount > 0 || tab === 'removed' ? ['removed' as const] : [])];

  return (
    <div className="page library">
      <PageHead brand title="Library" actions={<>
        <button className="icon-btn" onClick={startRefresh} disabled={refresh?.running} aria-label="Rescan library" title="Rescan library"><Icon name="refresh" className={refresh?.running ? 'spin' : ''} /></button>
        <a className="icon-btn" href={href.radio()} aria-label="Radio & Podcasts" title="Radio & Podcasts"><Icon name="radio" /></a>
        <a className="icon-btn" href={href.stats()} aria-label="Your stats" title="Your stats"><Icon name="chart" /></a>
        <a className="icon-btn" href={href.settings()} aria-label="Settings"><Icon name="settings" /></a>
      </>} />
      <div className="chips tabs" role="tablist">
        {tabs.map((t) => (
          <a key={t} role="tab" aria-selected={tab === t} className={`chip${tab === t ? ' on' : ''}`} href={href.library(t)} onClick={(e) => { e.preventDefault(); history.replaceState(null, '', href.library(t)); dispatchEvent(new HashChangeEvent('hashchange')); }}>
            {TAB_LABEL[t]}{t === 'removed' && <span className="count">{removedCount}</span>}
          </a>
        ))}
      </div>
      {tab !== 'playlists' && tab !== 'removed' && tab !== 'liked' && tab !== 'folders' && (
        <div className="filter-row">
          {tab !== 'years' && <div className="search-box small">
            <Icon name="search" size={18} />
            <input type="search" placeholder={`Filter ${TAB_LABEL[tab].toLowerCase()}`} value={filter} onChange={(e) => setFilter(e.target.value)} aria-label={`Filter ${TAB_LABEL[tab]}`} />
          </div>}
          <select className="select" value={source} onChange={(e) => setSource(e.target.value as SourceFilter)} aria-label="Source">
            {(['all', 'local', 'streaming'] as SourceFilter[]).map((s) => <option key={s} value={s}>{SOURCE_LABEL[s]}</option>)}
          </select>
        </div>
      )}
      {refresh?.running && <div className="notice subtle"><Icon name="refresh" size={16} className="spin" /> Scanning{refresh.progress?.total ? ` ${refresh.progress.processed}/${refresh.progress.total}` : '…'}</div>}
      {tab === 'playlists' && <Playlists />}
      {tab === 'liked' && <LikedTab />}
      {tab === 'albums' && <Albums q={q} source={source} />}
      {tab === 'artists' && <Artists q={q} source={source} />}
      {tab === 'genres' && <GenresTab q={q} source={source} />}
      {tab === 'years' && <YearsTab source={source} />}
      {tab === 'folders' && <FoldersTab />}
      {tab === 'songs' && <Songs q={q} source={source} />}
      {tab === 'removed' && <RemovedList onChanged={setRemovedCount} />}
    </div>
  );
}

function Playlists() {
  const { playlists, smartPlaylists, reloadPlaylists, toast } = useAppData();
  const [editor, setEditor] = useState(false);
  const [joining, setJoining] = useState(false);
  const importM3U = useImportM3U();
  const create = async () => {
    const name = window.prompt('Playlist name');
    if (!name?.trim()) return;
    const p = await backend.createPlaylist(name);
    await reloadPlaylists();
    toast(`Created ${p.name}`);
    go(href.playlist(p.id));
  };
  return (
    <div className="list">
      <button className="link-row" onClick={create}>
        <span className="pl-tile add" style={{ width: 56, height: 56 }}><Icon name="plus" size={26} /></span>
        <span className="trow-text"><span className="trow-title">New playlist</span><span className="trow-sub">Mix songs from any source</span></span>
      </button>
      <button className="link-row" onClick={() => setEditor(true)}>
        <span className="pl-tile add" style={{ width: 56, height: 56 }}><Icon name="sparkle" size={26} /></span>
        <span className="trow-text"><span className="trow-title">New smart playlist</span><span className="trow-sub">Fills itself from rules: plays, ratings, dates, genre…</span></span>
      </button>
      {backend.shared?.available && <button className="link-row" onClick={() => setJoining(true)}>
        <span className="pl-tile add" style={{ width: 56, height: 56 }}><Icon name="shared" size={26} /></span>
        <span className="trow-text"><span className="trow-title">Join a shared playlist</span><span className="trow-sub">Paste the link someone sent you</span></span>
      </button>}
      <JoinSheet open={joining} onClose={() => setJoining(false)} />
      <button className="link-row" onClick={() => void importM3U()}>
        <span className="pl-tile add" style={{ width: 56, height: 56 }}><Icon name="listPlus" size={26} /></span>
        <span className="trow-text"><span className="trow-title">Import a playlist file</span><span className="trow-sub">.m3u / .m3u8 from another player or computer</span></span>
      </button>
      {smartPlaylists.map((p) => <LinkRow key={p.id} to={href.smart(p.id)} art={<PlaylistTile name={p.name} size={56} art={p.art} smart />} title={p.name} sub={`Smart playlist · ${plural(p.trackCount, 'song')}`} />)}
      <SmartEditor open={editor} onClose={() => setEditor(false)} onSaved={(p) => { setEditor(false); void reloadPlaylists(); toast(`Created ${p.name}`); go(href.smart(p.id)); }} />
      {playlists.map((p) => <LinkRow key={p.id} to={href.playlist(p.id)} art={<PlaylistTile name={p.name} size={56} art={p.art} source={p.source} />} title={p.name} sub={`${p.source ? (p.source.service === 'shared' ? 'Shared playlist' : `${SOURCE_NAME[p.source.service]} playlist`) : 'Playlist'} · ${plural(p.trackCount, 'song')}`} />)}
    </div>
  );
}

const PAGE = 120;

/** Removing albums/artists: Select + Remove (with Undo) and Remove all (everything the search + filter shows). */
function RemoveControls({ kind, q, source, total, sel, busy, setBusy }: {
  kind: 'albums' | 'artists'; q: string; source: SourceFilter; total: number;
  sel: ReturnType<typeof useSelection>; busy: boolean; setBusy: (b: boolean) => void;
}) {
  const remove = useRemoveFromLibrary();
  const noun = kind === 'albums' ? 'album' : 'artist';
  const run = async (keys: string[] | undefined, undo: boolean) => {
    setBusy(true);
    try {
      const ids = await backend.browseTrackIds({ kind, keys, q: keys ? undefined : q, source });
      const what = keys ? `${plural(keys.length, noun)} (${plural(ids.length, 'song')})` : `${plural(ids.length, 'song')}`;
      await remove(ids, what, { undo });
    } finally { setBusy(false); }
  };
  const removeSelected = async () => {
    if (!sel.selected?.size) return;
    const n = sel.selected.size;
    if (!window.confirm(`Remove ${plural(n, noun)} and all their songs from your library?\n\nThey're also taken out of every playlist, Liked and the queue. Files on your phone are never deleted. Restore any time from Library › Removed.`)) return;
    await run([...sel.selected], true);
    sel.stop();
  };
  const removeAll = async () => {
    const shown = [q ? `matching “${q}”` : null, source !== 'all' ? `from ${SOURCE_LABEL[source]}` : null].filter(Boolean).join(' ');
    if (!window.confirm(`Remove all ${plural(total, noun)}${shown ? ` ${shown}` : ''} and every one of their songs from your library?\n\nThey're also taken out of every playlist, Liked and the queue. Files on your phone are never deleted. This can't be undone here, but Library › Removed can restore them.`)) return;
    await run(undefined, false);
    sel.stop();
  };
  if (sel.selected) return <SelectBar sel={sel} noun={kind} action="Remove" icon="trash" busy={busy} onAction={() => void removeSelected()} />;
  return (
    <div className="row-gap list-actions">
      <button className="pill small" onClick={sel.start}><Icon name="check" size={16} /> Select</button>
      <button className="pill small danger" disabled={busy} onClick={() => void removeAll()}><Icon name="trash" size={16} /> Remove all</button>
    </div>
  );
}

function Albums({ q, source }: { q: string; source: SourceFilter }) {
  const { libraryVersion } = useAppData();
  const [limit, setLimit] = useState(PAGE);
  const [busy, setBusy] = useState(false);
  useEffect(() => setLimit(PAGE), [q, source]);
  const { data, error } = useLoad((signal) => backend.albums({ q, source, limit }, signal), [q, source, limit, libraryVersion]);
  const sel = useSelection(data?.albums.map((a) => a.key) ?? []);
  if (error) return <ErrorNotice message={error} />;
  if (!data) return <div className="muted pad">Loading…</div>;
  if (!data.total) return <div className="empty">{q ? `No albums match “${q}”.` : 'No albums yet.'}</div>;
  return (
    <>
      <RemoveControls kind="albums" q={q} source={source} total={data.total} sel={sel} busy={busy} setBusy={setBusy} />
      <div className="grid">{data.albums.map((a) => sel.selected
        ? <AlbumCard key={a.key} a={a} selected={sel.selected.has(a.key)} onToggle={() => sel.toggle(a.key)} />
        : <AlbumCard key={a.key} a={a} />)}</div>
      {data.total > data.albums.length && <div className="more"><button className="pill" onClick={() => setLimit((l) => l + PAGE)}>Show more</button></div>}
    </>
  );
}

function Artists({ q, source }: { q: string; source: SourceFilter }) {
  const { libraryVersion } = useAppData();
  const [limit, setLimit] = useState(200);
  const [busy, setBusy] = useState(false);
  const { data, error } = useLoad((signal) => backend.artists({ q, source, limit }, signal), [q, source, limit, libraryVersion]);
  const sel = useSelection(data?.artists.map((a) => a.key) ?? []);
  if (error) return <ErrorNotice message={error} />;
  if (!data) return <div className="muted pad">Loading…</div>;
  if (!data.total) return <div className="empty">{q ? `No artists match “${q}”.` : 'No artists yet.'}</div>;
  return (
    <>
      <RemoveControls kind="artists" q={q} source={source} total={data.total} sel={sel} busy={busy} setBusy={setBusy} />
      <div className="list">
        {data.artists.map((a) => {
          const art = <Artwork track={a.cover} size={56} className="round" />;
          const sub = `${plural(a.albumCount, 'album')} · ${plural(a.trackCount, 'song')}`;
          if (!sel.selected) return <LinkRow key={a.key} to={href.artist(a.name)} art={art} title={a.name} sub={sub} />;
          const on = sel.selected.has(a.key);
          return (
            <button key={a.key} className={`link-row select-row${on ? ' ticked' : ''}`} role="checkbox" aria-checked={on} onClick={() => sel.toggle(a.key)}>
              <span className={`trow-check${on ? ' on' : ''}`} aria-hidden="true">{on && <Icon name="check" size={16} strokeWidth={3} />}</span>
              {art}
              <span className="trow-text"><span className="trow-title">{a.name}</span><span className="trow-sub">{sub}</span></span>
            </button>
          );
        })}
        {data.total > data.artists.length && <div className="more"><button className="pill" onClick={() => setLimit((l) => l + 200)}>Show more</button></div>}
      </div>
    </>
  );
}

const SORT_KEY = 'ump.songSort.v1';
const SORT_LABEL: Record<TrackSort, string> = { default: 'Artist & album', plays: 'Most played', rating: 'Highest rated', recent: 'Recently played' };

function Songs({ q, source }: { q: string; source: SourceFilter }) {
  const player = usePlayer();
  const { libraryVersion } = useAppData();
  const [extra, setExtra] = useState<Track[]>([]);
  const [sort, setSort] = useState<TrackSort>(() => cleanTrackSort(localStorage.getItem(SORT_KEY)));
  useEffect(() => { localStorage.setItem(SORT_KEY, sort); }, [sort]);
  useEffect(() => setExtra([]), [q, source, sort, libraryVersion]);
  const { data, error, loading } = useLoad((signal) => backend.tracks({ q, source, sort, limit: 200 }, signal), [q, source, sort, libraryVersion]);
  const sel = useSelection([...(data?.tracks ?? []), ...extra].map((t) => t.id));
  const [editing, setEditing] = useState(false);
  if (error) return <ErrorNotice message={error} />;
  if (!data) return <div className="muted pad">Loading…</div>;
  const tracks = [...data.tracks, ...extra];
  const picked = sel.selected ? tracks.filter((t) => sel.selected!.has(t.id)) : [];
  return (
    <>
      {sel.selected
        ? <SelectBar sel={sel} noun="songs" action="Edit info" icon="edit" onAction={() => setEditing(true)} />
        : <>
          <PlayRow tracks={tracks} loadAll={tracks.length < data.total ? () => allTracks({ q, source, sort }) : undefined} title={q ? `Songs matching “${q}”` : 'All songs'} subtitle={plural(data.total, 'song')} extra={
            <select className="select" value={sort} onChange={(e) => setSort(cleanTrackSort(e.target.value))} aria-label="Sort songs">
              {TRACK_SORTS.map((k) => <option key={k} value={k}>{SORT_LABEL[k]}</option>)}
            </select>} />
          {tracks.length > 0 && <div className="songs-tools">
            <button className="pill small" onClick={sel.start}><Icon name="check" size={16} /> Select</button>
            <a className="pill small" href={href.duplicates()}><Icon name="copy" size={16} /> Find duplicates</a>
          </div>}
        </>}
      <BatchEditSheet tracks={picked} open={editing} onDismiss={() => setEditing(false)} onDone={() => sel.stop()} />
      <TrackList items={tracks.map((t) => ({ key: t.id, track: t }))} onPlay={(i) => player.playTracks(tracks, i)}
        selected={sel.selected ?? undefined} onToggleSelect={sel.toggle}
        empty={q ? `No songs match “${q}”.` : 'No songs yet — rescan or add a source in Settings.'} />
      {tracks.length < data.total && (
        <div className="more"><button className="pill" disabled={loading} onClick={async () => {
          const p = await backend.tracks({ q, source, sort, limit: 200, offset: tracks.length });
          setExtra((x) => [...x, ...p.tracks]);
        }}>Show more ({data.total - tracks.length})</button></div>
      )}
    </>
  );
}

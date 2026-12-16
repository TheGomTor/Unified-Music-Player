import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { LikesStore, type LikesState, type PlaylistSummary, type SmartSummary, type ProviderInfo, type Track, plainError } from '@ump/core';
import { backend, type LibraryStats, type RefreshStatus } from './backend';
import { logError } from './log/errorLog';
import { onStatsChange } from './components/useStats';
import { AUTO_DELETE_DAYS, runAutoDelete } from './components/removedAutoDelete';
import { runFix } from './components/ErrorNotice';

interface AppData {
  playlists: PlaylistSummary[];
  /** Smart playlists (rules), shown next to the user's playlists. */
  smartPlaylists: SmartSummary[];
  providers: ProviderInfo[];
  stats: LibraryStats | null;
  refresh: RefreshStatus | null;
  /** Bumped when the catalog changes so views refetch. */
  libraryVersion: number;
  /** Bumped when any playlist changes. */
  playlistVersion: number;
  reloadPlaylists: () => Promise<void>;
  /** Re-read library counts/lists and playlists after a change (e.g. songs removed or restored). */
  reloadLibrary: () => Promise<void>;
  startRefresh: () => Promise<void>;
  /** Show a short message; `action` adds a button (e.g. Undo) and keeps it up a little longer. */
  toast: (msg: string, action?: ToastAction) => void;
  toasts: Toast[];
  dismissToast: (id: number) => void;
  serverError: string | null;
  likes: LikesState;
  isLiked: (trackId: string) => boolean;
  isAlbumLiked: (album: string, artist: string) => boolean;
  /** Like/unlike songs; YouTube songs are saved to the library first. */
  setLiked: (tracks: Track[], liked: boolean) => Promise<void>;
  /** Like/unlike an album; `tracks` (YouTube albums) are saved to the library first. */
  setAlbumLiked: (album: string, artist: string, liked: boolean, tracks?: Track[]) => Promise<void>;
  /** Make sure songs from outside the synced sources (YouTube) are in the library. */
  saveTracks: (tracks: Track[]) => Promise<void>;
  /** Unlike songs by id (works for unavailable ones too); `undo` offers putting them back exactly. */
  unlikeSongs: (trackIds: string[], opts?: { undo?: boolean }) => Promise<void>;
  /** Unlike albums by key; `undo` offers putting them back exactly. */
  unlikeAlbums: (keys: string[], opts?: { undo?: boolean }) => Promise<void>;
  /** Re-read the Liked lists (e.g. after songs were restored together with their likes). */
  refreshLikes: () => Promise<void>;
}

export interface ToastAction { label: string; run: () => void }
export interface Toast { id: number; msg: string; action?: ToastAction }

const Ctx = createContext<AppData | null>(null);
export const useAppData = () => { const c = useContext(Ctx); if (!c) throw new Error('no AppData'); return c; };

export function AppDataProvider({ children }: { children: ReactNode }) {
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [smartPlaylists, setSmartPlaylists] = useState<SmartSummary[]>([]);
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [stats, setStats] = useState<LibraryStats | null>(null);
  const [refresh, setRefresh] = useState<RefreshStatus | null>(null);
  const [libraryVersion, setLibraryVersion] = useState(0);
  const [playlistVersion, setPlaylistVersion] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [serverError, setServerError] = useState<string | null>(null);
  const [likes, setLikes] = useState<LikesState>({ tracks: [], albums: [] });
  const toastId = useRef(0);
  const lastTotal = useRef<number | null>(null);

  const dismissToast = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const toast = useCallback((raw: string, action?: ToastAction) => {
    if (/^(Couldn't|Can't|Something went wrong)/.test(raw)) logError('app', raw);
    // Technical parts in plain words ("Couldn't save: Jellyfin answered HTTP 401" → "Couldn't save. Your Jellyfin
    // sign-in has ended…"), with a Sign in again button when there's no other action. The exact text is logged above.
    const cut = /^((?:Couldn't|Can't|Something went wrong)[^:]*):\s*(.+)$/s.exec(raw);
    const p = plainError(cut ? cut[2] : raw);
    const msg = p.changed ? (cut ? `${cut[1]}. ${p.text}` : p.text) : raw;
    if (!action && p.fix?.kind === 'settings') { const fix = p.fix; action = { label: fix.label, run: () => runFix(fix) }; }
    const id = ++toastId.current;
    setToasts((t) => [...t.slice(-3), { id, msg, action }]);
    setTimeout(() => dismissToast(id), action ? 7000 : 3500);
  }, [dismissToast]);

  const reloadPlaylists = useCallback(async () => {
    const [r, s] = await Promise.all([backend.playlists(), backend.smartPlaylists().catch((e) => { logError('library', e); return null; })]);
    setPlaylists(r.playlists);
    if (s) setSmartPlaylists(s.playlists);
    setPlaylistVersion((v) => v + 1);
  }, []);

  const loadProviders = useCallback(async () => {
    try {
      const r = await backend.providers();
      setProviders(r.providers);
      setStats(r.stats);
      setRefresh(r.refresh);
      setServerError(null);
      if (lastTotal.current !== null && lastTotal.current !== r.stats.total) setLibraryVersion((v) => v + 1);
      lastTotal.current = r.stats.total;
      return r.refresh;
    } catch (e) {
      logError('library', e);
      setServerError(backend.kind === 'server' ? `Can't reach the music server (${(e as Error).message}). Is it running on port 4000?` : `Library error: ${(e as Error).message}`);
      return null;
    }
  }, []);

  // Poll while a refresh/scan is running so counts and progress update live.
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const poll = useCallback(async () => {
    const st = await loadProviders();
    if (pollTimer.current) clearTimeout(pollTimer.current);
    if (st?.running) pollTimer.current = setTimeout(poll, 700);
    else setLibraryVersion((v) => v + 1);
  }, [loadProviders]);

  const startRefresh = useCallback(async () => {
    await backend.refreshAll();
    toast('Refreshing library…');
    poll();
  }, [poll, toast]);

  const reloadLibrary = useCallback(async () => {
    await Promise.all([poll(), reloadPlaylists().catch(() => {})]);
  }, [poll, reloadPlaylists]);

  const likedIds = useMemo(() => new Set(likes.tracks.map((t) => t.trackId)), [likes]);
  const likedAlbums = useMemo(() => new Set(likes.albums.map((a) => a.key)), [likes]);
  const isLiked = useCallback((id: string) => likedIds.has(id), [likedIds]);
  const isAlbumLiked = useCallback((album: string, artist: string) => likedAlbums.has(LikesStore.albumKey(album, artist)), [likedAlbums]);
  const saveTracks = useCallback(async (tracks: Track[]) => {
    if (!backend.saveTracks || !tracks.some((t) => t.providerId === 'youtube' || t.providerId === 'spotify' || t.providerId === 'tidal' || t.providerId === 'soundcloud' || t.providerId === 'audius' || t.providerId === 'mixcloud')) return;
    await backend.saveTracks(tracks);
    setLibraryVersion((v) => v + 1);
  }, []);
  const setLiked = useCallback(async (tracks: Track[], liked: boolean) => {
    try {
      if (liked) await saveTracks(tracks);
      setLikes(await backend.setTracksLiked(tracks.map((t) => t.id), liked));
      setPlaylistVersion((v) => v + 1);
    } catch (e) { toast(`Couldn't update Liked songs: ${(e as Error).message}`); }
  }, [saveTracks, toast]);
  const setAlbumLiked = useCallback(async (album: string, artist: string, liked: boolean, tracks: Track[] = []) => {
    try {
      if (liked) await saveTracks(tracks);
      setLikes(await backend.setAlbumLiked(album, artist, liked));
      toast(liked ? `Added "${album}" to Liked albums` : `Removed "${album}" from Liked albums`);
    } catch (e) { toast(`Couldn't update Liked albums: ${(e as Error).message}`); }
  }, [saveTracks, toast]);
  const likesRef = useRef(likes);
  likesRef.current = likes;
  const unlikeSongs = useCallback(async (trackIds: string[], opts: { undo?: boolean } = {}) => {
    const ids = new Set(trackIds);
    const before = likesRef.current.tracks.filter((t) => ids.has(t.trackId));
    try {
      setLikes(await backend.setTracksLiked([...ids], false));
      setPlaylistVersion((v) => v + 1);
    } catch (e) { toast(`Couldn't update Liked songs: ${(e as Error).message}`); return; }
    const what = before.length === 1 ? `"${before[0].title || 'song'}"` : `${before.length} songs`;
    toast(`Removed ${what} from Liked songs`, opts.undo && before.length ? {
      label: 'Undo',
      run: () => {
        backend.restoreLikedTracks(before).then((l) => { setLikes(l); setPlaylistVersion((v) => v + 1); },
          (e) => toast(`Couldn't undo: ${(e as Error).message}`));
      },
    } : undefined);
  }, [toast]);
  const unlikeAlbums = useCallback(async (keys: string[], opts: { undo?: boolean } = {}) => {
    const set = new Set(keys);
    const before = likesRef.current.albums.filter((a) => set.has(a.key));
    try { setLikes(await backend.unlikeAlbums([...set])); }
    catch (e) { toast(`Couldn't update Liked albums: ${(e as Error).message}`); return; }
    const what = before.length === 1 ? `"${before[0].album}"` : `${before.length} albums`;
    toast(`Removed ${what} from Liked albums`, opts.undo && before.length ? {
      label: 'Undo',
      run: () => { backend.restoreLikedAlbums(before).then(setLikes, (e) => toast(`Couldn't undo: ${(e as Error).message}`)); },
    } : undefined);
  }, [toast]);
  const refreshLikes = useCallback(async () => { setLikes(await backend.likes()); }, []);
  useEffect(() => { backend.likes().then(setLikes, () => {}); }, [libraryVersion]);
  // Smart playlists follow play counts and ratings: refresh their counts shortly after a change.
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    const off = onStatsChange(() => {
      if (t) clearTimeout(t);
      t = setTimeout(() => { backend.smartPlaylists().then((s) => setSmartPlaylists(s.playlists), () => {}); }, 1500);
    });
    return () => { off(); if (t) clearTimeout(t); };
  }, []);
  // Imports (Spotify/YouTube) add playlists from outside the UI.
  useEffect(() => { if (libraryVersion) reloadPlaylists().catch(() => {}); }, [libraryVersion, reloadPlaylists]);

  // The on-device backend refreshes by itself (on launch); follow its changes.
  useEffect(() => backend.subscribe?.(() => { poll(); }), [poll]);

  // Removed songs past their week are deleted for good, once per start (after the splash, as Android may ask about files).
  useEffect(() => {
    const t = setTimeout(() => {
      void runAutoDelete().then((r) => { if (r?.deleted) toast(`Deleted ${r.deleted} song${r.deleted === 1 ? '' : 's'} removed over ${AUTO_DELETE_DAYS} days ago`); });
    }, 6000);
    return () => clearTimeout(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Weekly tidy-up of stored copies nothing uses any more (covers, lyrics, artist info), a while after start-up.
  useEffect(() => {
    const t = setTimeout(() => { void backend.storage?.tidy().catch((e: Error) => logError('storage', `Tidy-up failed: ${e.message}`)); }, 45_000);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    poll();
    reloadPlaylists().catch(() => {});
    return () => { if (pollTimer.current) clearTimeout(pollTimer.current); };
  }, [poll, reloadPlaylists]);

  return (
    <Ctx.Provider value={{ playlists, smartPlaylists, providers, stats, refresh, libraryVersion, playlistVersion, reloadPlaylists, reloadLibrary, startRefresh, toast, toasts, dismissToast, serverError,
      likes, isLiked, isAlbumLiked, setLiked, setAlbumLiked, saveTracks, unlikeSongs, unlikeAlbums, refreshLikes }}>
      {children}
    </Ctx.Provider>
  );
}

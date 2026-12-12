import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { PlaylistSummary, ProviderInfo } from '@ump/core';
import { backend, type LibraryStats, type RefreshStatus } from './backend';

interface AppData {
  playlists: PlaylistSummary[];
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
  toast: (msg: string) => void;
  toasts: { id: number; msg: string }[];
  serverError: string | null;
}

const Ctx = createContext<AppData | null>(null);
export const useAppData = () => { const c = useContext(Ctx); if (!c) throw new Error('no AppData'); return c; };

export function AppDataProvider({ children }: { children: ReactNode }) {
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [stats, setStats] = useState<LibraryStats | null>(null);
  const [refresh, setRefresh] = useState<RefreshStatus | null>(null);
  const [libraryVersion, setLibraryVersion] = useState(0);
  const [playlistVersion, setPlaylistVersion] = useState(0);
  const [toasts, setToasts] = useState<{ id: number; msg: string }[]>([]);
  const [serverError, setServerError] = useState<string | null>(null);
  const toastId = useRef(0);
  const lastTotal = useRef<number | null>(null);

  const toast = useCallback((msg: string) => {
    const id = ++toastId.current;
    setToasts((t) => [...t.slice(-3), { id, msg }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3500);
  }, []);

  const reloadPlaylists = useCallback(async () => {
    const r = await backend.playlists();
    setPlaylists(r.playlists);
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

  // The on-device backend refreshes by itself (on launch); follow its changes.
  useEffect(() => backend.subscribe?.(() => { poll(); }), [poll]);

  useEffect(() => {
    poll();
    reloadPlaylists().catch(() => {});
    return () => { if (pollTimer.current) clearTimeout(pollTimer.current); };
  }, [poll, reloadPlaylists]);

  return (
    <Ctx.Provider value={{ playlists, providers, stats, refresh, libraryVersion, playlistVersion, reloadPlaylists, reloadLibrary, startRefresh, toast, toasts, serverError }}>
      {children}
    </Ctx.Provider>
  );
}

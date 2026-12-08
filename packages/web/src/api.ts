import type { Track, Playlist, PlaylistSummary, ProviderInfo } from '@ump/core';

export type SourceFilter = 'all' | 'local' | 'streaming';
export interface TrackPage { tracks: Track[]; total: number; limit: number; offset: number }
export interface LibraryStats { total: number; local: number; streaming: number; byProvider: Record<string, number> }
export interface RefreshResult { providerId: string; added: number; updated: number; removed: number; total: number; errors: string[]; durationMs: number }
export interface RefreshStatus { running: boolean; providerId: string | null; progress: { phase: string; processed: number; total: number } | null; lastResults: Record<string, RefreshResult> }

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data as T;
}

const qs = (o: Record<string, string | number | undefined>) =>
  new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])).toString();

export const api = {
  tracks: (o: { q?: string; source?: SourceFilter; provider?: string; limit?: number; offset?: number }, signal?: AbortSignal) =>
    fetch(`/api/tracks?${qs(o)}`, { signal }).then(async (r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return (await r.json()) as TrackPage; }),
  providers: () => req<{ providers: ProviderInfo[]; stats: LibraryStats; refresh: RefreshStatus }>('GET', '/api/providers'),
  refreshAll: () => req<{ started: boolean }>('POST', '/api/library/refresh?wait=false'),
  refreshStatus: () => req<RefreshStatus>('GET', '/api/library/status'),
  playlists: () => req<{ playlists: PlaylistSummary[] }>('GET', '/api/playlists'),
  playlist: (id: number) => req<Playlist>('GET', `/api/playlists/${id}`),
  createPlaylist: (name: string, trackIds: string[] = []) => req<Playlist>('POST', '/api/playlists', { name, trackIds }),
  renamePlaylist: (id: number, name: string) => req<Playlist>('PATCH', `/api/playlists/${id}`, { name }),
  setPlaylistEntries: (id: number, trackIds: string[]) => req<Playlist>('PUT', `/api/playlists/${id}/entries`, { trackIds }),
  appendToPlaylist: (id: number, trackIds: string[]) => req<Playlist>('POST', `/api/playlists/${id}/entries`, { trackIds }),
  deletePlaylist: (id: number) => req<void>('DELETE', `/api/playlists/${id}`),
};

export const artworkUrl = (t: Track, size = 300) => (t.hasArtwork ? `/api/tracks/${encodeURIComponent(t.id)}/artwork?size=${size}` : null);

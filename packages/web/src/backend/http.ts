import { youtubeThumbnail, type DuplicateGroup, type DuplicateMerge, type ArtStatus, type Track, type Playlist, type PlaylistEntry, type PlaylistSummary, type ProviderInfo, type SongTags, type LikesState, type LikedTrack, type LikedAlbum, type TrackStats, type ListenOutcome, type LyricsAnswer, type ArtistInfoAnswer, type SimilarAnswer, type LyricsCandidate, type LyricsPick, type SmartSummary, type SmartDetail, type SmartPlaylist, type SmartPlaylistInput, type BackupData, type BackupResult, type M3uEntry, type ListenInfo, type ListeningStats, type StatsPeriod, type YearRecap } from '@ump/core';
import type { BatchTagChange, BatchTagResult, AlbumPage, AlbumQuery, ArtistPage, ArtistQuery, Backend, BrowseSelection, GenreQuery, GenreSummary, DecadeSummary, SongSelection, SourceFilter, FolderView, MusicFolder, EntrySnapshot, LibraryStats, RefreshStatus, RemovedTrack, TrackPage, TracksQuery } from './types';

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

/** Talks to the Node server (`packages/server`). */
export class HttpBackend implements Backend {
  readonly kind = 'server' as const;
  constructor(private base = '') {}

  async tracks(o: TracksQuery, signal?: AbortSignal): Promise<TrackPage> {
    const r = await fetch(`${this.base}/api/tracks?${qs({ ...o })}`, { signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }
  async albums(o: AlbumQuery = {}, signal?: AbortSignal): Promise<AlbumPage> {
    const r = await fetch(`${this.base}/api/albums?${qs({ ...o })}`, { signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }
  async artists(o: ArtistQuery = {}, signal?: AbortSignal): Promise<ArtistPage> {
    const r = await fetch(`${this.base}/api/artists?${qs({ ...o })}`, { signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }
  async genres(o: GenreQuery = {}, signal?: AbortSignal): Promise<{ genres: GenreSummary[] }> {
    const r = await fetch(`${this.base}/api/genres?${qs({ ...o })}`, { signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }
  async years(o: { source?: SourceFilter } = {}, signal?: AbortSignal): Promise<{ decades: DecadeSummary[] }> {
    const r = await fetch(`${this.base}/api/years?${qs({ ...o })}`, { signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }
  async browseSongs(sel: SongSelection, signal?: AbortSignal): Promise<Track[]> {
    const r = await fetch(`${this.base}/api/browse/songs?${qs({ ...sel })}`, { signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return (await r.json()).tracks;
  }
  async folder(path: string, signal?: AbortSignal): Promise<FolderView> {
    const r = await fetch(`${this.base}/api/folders?${qs({ path })}`, { signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }
  async folderTracks(path: string) { return (await req<{ tracks: Track[] }>('GET', `${this.base}/api/folders/tracks?${qs({ path })}`)).tracks; }
  musicFolders() { return req<{ folders: MusicFolder[]; excluded: string[] }>('GET', `${this.base}/api/folders/all`); }
  setFolderExcluded(path: string, excluded: boolean) { return req<{ excluded: string[] }>('PUT', `${this.base}/api/folders/excluded`, { path, excluded }); }
  async browseTrackIds(sel: BrowseSelection) { return (await req<{ trackIds: string[] }>('POST', `${this.base}/api/library/browse-ids`, sel)).trackIds; }
  providers() { return req<{ providers: ProviderInfo[]; stats: LibraryStats; refresh: RefreshStatus }>('GET', `${this.base}/api/providers`); }
  async refreshAll() { await req('POST', `${this.base}/api/library/refresh?wait=false`); }
  playlists() { return req<{ playlists: PlaylistSummary[] }>('GET', `${this.base}/api/playlists`); }
  playlist(id: number) { return req<Playlist>('GET', `${this.base}/api/playlists/${id}`); }
  radio(seeds: Track[], exclude: string[], count: number) { return req<{ tracks: Track[] }>('POST', `${this.base}/api/radio`, { seeds, exclude, count }).then((r) => r.tracks); }
  createPlaylist(name: string, trackIds: string[] = []) { return req<Playlist>('POST', `${this.base}/api/playlists`, { name, trackIds }); }
  renamePlaylist(id: number, name: string) { return req<Playlist>('PATCH', `${this.base}/api/playlists/${id}`, { name }); }
  restorePlaylistEntries(id: number, entries: EntrySnapshot[]) { return req<Playlist>('PUT', `${this.base}/api/playlists/${id}/entries/restore`, { entries }); }
  setPlaylistEntries(id: number, trackIds: string[]) { return req<Playlist>('PUT', `${this.base}/api/playlists/${id}/entries`, { trackIds }); }
  appendToPlaylist(id: number, trackIds: string[]) { return req<Playlist>('POST', `${this.base}/api/playlists/${id}/entries`, { trackIds }); }
  deletePlaylist(id: number) { return req<void>('DELETE', `${this.base}/api/playlists/${id}`); }
  duplicates() { return req<{ groups: DuplicateGroup[] }>('GET', `${this.base}/api/duplicates`).then((r) => r.groups); }
  mergeDuplicates(merges: DuplicateMerge[]) { return req<{ removed: number; playlists: number }>('POST', `${this.base}/api/duplicates/merge`, { merges }); }
  removeTracks(trackIds: string[]) { return req<{ removed: number; playlistEntries: number }>('POST', `${this.base}/api/library/remove`, { trackIds }); }
  similarMusic(name: string) { return req<SimilarAnswer>('GET', `${this.base}/api/artists/similar?name=${encodeURIComponent(name)}`); }
  artistInfo(name: string) { return req<ArtistInfoAnswer>('GET', `${this.base}/api/artists/info?name=${encodeURIComponent(name)}`); }
  lyrics(track: Track) { return req<LyricsAnswer>('GET', `${this.base}/api/tracks/${encodeURIComponent(track.id)}/lyrics`); }
  searchLyrics(q: { title: string; artist: string; durationSec?: number | null }) {
    const p = new URLSearchParams({ title: q.title, artist: q.artist });
    if (q.durationSec) p.set('duration', String(q.durationSec));
    return req<{ results: LyricsCandidate[] }>('GET', `${this.base}/api/lyrics/search?${p}`).then((r) => r.results);
  }
  pickLyrics(track: Track, pick: LyricsPick | null) { return req<LyricsAnswer>('PUT', `${this.base}/api/tracks/${encodeURIComponent(track.id)}/lyrics/pick`, { pick }); }
  setLyricsOffset(track: Track, offset: number) { return req<LyricsAnswer>('PUT', `${this.base}/api/tracks/${encodeURIComponent(track.id)}/lyrics/offset`, { offset }); }
  trackStats(trackIds: string[]) { return req<Record<string, TrackStats>>('POST', `${this.base}/api/stats`, { trackIds }); }
  exportBackup() { return req<BackupData>('GET', `${this.base}/api/backup`); }
  importBackup(data: BackupData) { return req<BackupResult>('POST', `${this.base}/api/backup/merge`, data); }
  async playlistM3U(trackIds: string[], name: string) {
    const res = await fetch(`${this.base}/api/m3u/export`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ trackIds, name }) });
    if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${res.status}`);
    return res.text();
  }
  importM3U(text: string, name: string) { return req<{ playlistId: number; name: string; matched: number; unmatched: M3uEntry[] }>('POST', `${this.base}/api/m3u/import`, { text, name }); }
  smartPlaylists() { return req<{ playlists: SmartSummary[] }>('GET', `${this.base}/api/smart`); }
  smartPlaylist(id: string) { return req<SmartDetail>('GET', `${this.base}/api/smart/${encodeURIComponent(id)}`); }
  createSmartPlaylist(input: SmartPlaylistInput) { return req<SmartPlaylist>('POST', `${this.base}/api/smart`, input); }
  updateSmartPlaylist(id: string, input: SmartPlaylistInput) { return req<SmartPlaylist>('PUT', `${this.base}/api/smart/${encodeURIComponent(id)}`, input); }
  async deleteSmartPlaylist(id: string) { await req('DELETE', `${this.base}/api/smart/${encodeURIComponent(id)}`); }
  async recordListen(trackId: string, outcome: ListenOutcome, info?: ListenInfo) { await req('POST', `${this.base}/api/stats/listen`, { trackId, outcome, info }); }
  listeningStats(period: StatsPeriod) { return req<ListeningStats>('GET', `${this.base}/api/stats/listening?period=${period}`); }
  yearRecap(year: number) { return req<{ recap: YearRecap | null }>('GET', `${this.base}/api/stats/recap/${year}`).then((r) => r.recap); }
  setRating(trackId: string, rating: number) { return req<TrackStats>('PUT', `${this.base}/api/stats/rating`, { trackId, rating }); }
  likes() { return req<LikesState>('GET', `${this.base}/api/likes`); }
  setTracksLiked(trackIds: string[], liked: boolean) { return req<LikesState>('PUT', `${this.base}/api/likes/tracks`, { trackIds, liked }); }
  unlikeAlbums(keys: string[]) { return req<LikesState>('PUT', `${this.base}/api/likes/albums/remove`, { keys }); }
  restoreLikedAlbums(albums: LikedAlbum[]) { return req<LikesState>('PUT', `${this.base}/api/likes/albums/restore`, { albums }); }
  restoreLikedTracks(tracks: LikedTrack[]) { return req<LikesState>('PUT', `${this.base}/api/likes/tracks/restore`, { tracks }); }
  setAlbumLiked(album: string, artist: string, liked: boolean) { return req<LikesState>('PUT', `${this.base}/api/likes/albums`, { album, artist, liked }); }
  likedSongs() { return req<{ entries: PlaylistEntry[] }>('GET', `${this.base}/api/likes/songs`); }
  removedTracks() { return req<{ tracks: RemovedTrack[] }>('GET', `${this.base}/api/library/removed`); }
  restoreTracks(trackIds: string[] | 'all') {
    return req<{ restored: number }>('POST', `${this.base}/api/library/restore`, trackIds === 'all' ? { all: true } : { trackIds });
  }
  deleteRemoved(trackIds: string[] | 'all') {
    return req<{ deleted: number; kept: number }>('POST', `${this.base}/api/library/removed/delete`, trackIds === 'all' ? { all: true } : { trackIds });
  }
  async tagInfo(trackId: string) {
    return req<{ editable: boolean; original: SongTags | null }>('GET', `${this.base}/api/tracks/${encodeURIComponent(trackId)}/tags`);
  }
  async editTagsMany(tracks: Track[], change: BatchTagChange): Promise<BatchTagResult> {
    const out: BatchTagResult = { updated: [], failed: [] };
    for (const t of tracks) {
      try { out.updated.push(await this.editTags(t.id, { title: t.title, artist: change.artist ?? t.artist, album: change.album ?? t.album })); }
      catch (e) { out.failed.push({ track: t, error: (e as Error).message }); }
    }
    return out;
  }
  editTags(trackId: string, tags: SongTags) { return req<Track>('PUT', `${this.base}/api/tracks/${encodeURIComponent(trackId)}/tags`, tags); }
  resetTags(trackId: string) { return req<Track>('DELETE', `${this.base}/api/tracks/${encodeURIComponent(trackId)}/tags`); }
  readonly artwork = {
    status: () => req<ArtStatus>('GET', `${this.base}/api/artwork/status`),
    fetchNow: async () => { await req('POST', `${this.base}/api/artwork/fetch?wait=false`); },
  };
  streamUrl(t: Track) {
    if (t.providerId === 'radio' || t.providerId === 'podcast') return t.url || 'about:invalid#no-stream-address';
    return `${this.base}/api/tracks/${encodeURIComponent(t.id)}/stream`; }
  artworkUrl(t: Track, size = 300) {
    if (t.providerId === 'radio' || t.providerId === 'podcast') return t.artworkUrl ?? null;
    if (t.providerId === 'youtube') return youtubeThumbnail(t.sourceId);
    return t.hasArtwork ? `${this.base}/api/tracks/${encodeURIComponent(t.id)}/artwork?size=${size}` : null;
  }
}

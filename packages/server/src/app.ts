import fs from 'node:fs';
import { installRequestGuard } from './requestGuard';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { findDuplicates, cleanMerges, combineStats, browseTrackIds, parseTrackId, summarizeAlbums, summarizeArtists, summarizeGenres, summarizeYears, browseSongs, browseFolder, folderTracks, listMusicFolders, cleanExcluded, cleanFolder, folderOfFile, inFolders, type FolderFile, cleanTrackSort, radioFromLibrary, type Track } from '@ump/core';
import type { Config } from './config';
import { openDatabase, type DB } from './db';
import { LibraryRepository, type SourceFilter } from './library/repository';
import { LibraryService } from './library/service';
import { PlaylistRepository } from './playlists';
import { LikesRepository } from './likes';
import { ListenHistoryRepository, StatsRepository } from './stats';
import { SmartRepository } from './smart';
import { BackupService } from './backup';
import { parseBackup, makeListenRecord, listeningStats, yearRecap, isStatsPeriod, type ListenInfo } from '@ump/core';
import { LyricsService } from './lyrics';
import { ProviderRegistry } from './providers/registry';
import { LocalFileProvider } from './providers/local';
import { MockStreamingProvider } from './providers/mock';
import { SubsonicProvider } from './providers/subsonic';
import { ProviderError } from './providers/types';
import { cleanTags } from './library/tags';
import { ArtService } from './library/art';
import type { CoverArtClientOptions } from '@ump/core';
import { sendStream } from './routes/stream';
import { createArtistInfoService, createSimilarService } from './artistInfo';
import type { ArtistInfoService, SimilarService } from '@ump/core';

export interface AppContext {
  db: DB;
  library: LibraryRepository;
  playlists: PlaylistRepository;
  providers: ProviderRegistry;
  service: LibraryService;
  art: ArtService;
  likes?: LikesRepository;
  /** Test hook: a lyrics service with a fake LRCLIB. */
  lyrics?: LyricsService;
  /** Test hook: artist info with a fake MusicBrainz/Wikipedia. */
  artistInfo?: ArtistInfoService;
  /** Test hook: similar music with a fake Deezer. */
  similar?: SimilarService;
}

/** Wire providers from config. Credentials are read here and never leave the server. */
export function createContext(
  config: Config, db: DB = openDatabase(config.dbPath),
  /** Tests pass their own providers; cover downloads then stay off unless `art` is given. */
  extra: { providers?: ProviderRegistry; art?: CoverArtClientOptions } = {},
): AppContext {
  const library = new LibraryRepository(db);
  const providers = extra.providers ?? new ProviderRegistry();
  if (!extra.providers) {
    providers.register(new LocalFileProvider(config.musicDir, library));
    if (config.mockStreaming) providers.register(new MockStreamingProvider());
    if (config.subsonic) {
      providers.register(new SubsonicProvider({
        ...config.subsonic,
        transcodeFormat: process.env.SUBSONIC_TRANSCODE || undefined,
        maxBitRate: Number(process.env.SUBSONIC_MAX_BITRATE) || undefined,
        maxTracks: Number(process.env.SUBSONIC_MAX_TRACKS) || undefined,
      }));
    }
  }
  const artEnabled = config.fetchArtwork && (!extra.providers || extra.art !== undefined);
  const art = new ArtService(library, artEnabled, { musicBrainzUrl: config.musicBrainzUrl, coverArtUrl: config.coverArtUrl, ...extra.art });
  const service = new LibraryService(library, providers);
  // After scans and syncs settle, look for covers of songs that still have none.
  service.onIdle = () => { art.run().catch(() => {}); };
  const playlists = new PlaylistRepository(db, library);
  const likes = new LikesRepository(db, library);
  if (!extra.providers && !config.mockStreaming) purgeDemo(db, library, playlists, likes);
  return { db, library, providers, playlists, likes, service, art };
}

/** The demo stream is off: delete its songs left from older versions (library, Liked, playlists, Removed). */
function purgeDemo(db: DB, library: LibraryRepository, playlists: PlaylistRepository, likes: LikesRepository) {
  const rows = db.prepare(`
    SELECT id FROM tracks WHERE provider_id = 'mock'
    UNION SELECT track_id FROM liked_tracks WHERE track_id LIKE 'mock:%'
    UNION SELECT track_id FROM playlist_entries WHERE track_id LIKE 'mock:%'
    UNION SELECT id FROM removed_tracks WHERE id LIKE 'mock:%'`).all() as { id: string }[];
  if (!rows.length) return;
  const ids = rows.map((r) => r.id);
  playlists.removeTracks(ids);
  likes.forget(ids);
  new StatsRepository(db).forget(ids);
  db.prepare(`DELETE FROM removed_tracks WHERE id LIKE 'mock:%'`).run();
  library.prune('mock', library.nextGeneration('mock'));
}

const idsBody = (body: unknown): string[] => {
  const ids = (body as { trackIds?: unknown })?.trackIds;
  if (ids === undefined) return [];
  if (!Array.isArray(ids) || !ids.every((x) => typeof x === 'string')) throw Object.assign(new Error('trackIds must be an array of strings'), { statusCode: 400 });
  return ids;
};

export async function buildApp(config: Config, ctx: AppContext = createContext(config), opts: { logger?: boolean } = {}): Promise<FastifyInstance> {
  // Removing a whole library sends every song id (tens of thousands): allow bigger bodies than the 1 MiB default.
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 16 * 1024 * 1024 });
  installRequestGuard(app, config);
  const { library, playlists, providers, service, art } = ctx;
  const likes = ctx.likes ?? new LikesRepository(ctx.db, library);
  const stats = new StatsRepository(ctx.db);
  const listens = new ListenHistoryRepository(ctx.db);
  const smart = new SmartRepository(ctx.db, library);
  const backup = new BackupService(ctx.db, library, playlists, likes, smart, config.musicDir);
  const lyricsService = ctx.lyrics ?? new LyricsService(ctx.db, { online: config.fetchLyrics });
  const artistInfo = ctx.artistInfo ?? createArtistInfoService(ctx.db, { online: config.fetchArtistInfo, client: { musicBrainzUrl: config.musicBrainzUrl } });
  const similar = ctx.similar ?? createSimilarService(ctx.db, { online: config.fetchArtistInfo });

  app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
    const code = err instanceof ProviderError ? err.statusCode : err.statusCode ?? 500;
    if (code >= 500) app.log.error(err);
    reply.code(code).send({ error: err.message });
  });

  // ---------- health & providers ----------
  app.get('/api/health', async () => ({ ok: true }));

  app.get('/api/providers', async () => ({ providers: await providers.info(), stats: library.stats(), refresh: service.status }));
  // Cover art downloads (MusicBrainz + Cover Art Archive) for songs without artwork.
  app.get('/api/artwork/status', async () => art.status());
  app.post<{ Querystring: { wait?: string } }>('/api/artwork/fetch', async (req) => {
    const run = art.run();
    if (req.query.wait !== 'false') await run;
    return art.status();
  });

  app.post<{ Params: { id: string } }>('/api/providers/:id/refresh', async (req) => service.refresh(req.params.id));

  app.post<{ Querystring: { wait?: string } }>('/api/library/refresh', async (req, reply) => {
    const run = service.refreshAll();
    if (req.query.wait === 'false') { run.catch(() => {}); return reply.code(202).send({ started: true }); }
    return { results: await run };
  });

  app.get('/api/library/status', async () => service.status);

  // Removing songs: hidden from the library and taken out of every playlist; syncs and rescans
  // don't bring them back. Only an explicit restore does.
  app.post('/api/library/remove', async (req) => {
    const ids = idsBody(req.body);
    const removed = library.removeTracks(ids);
    const playlistEntries = playlists.removeTracks(removed);
    likes.forget(removed);
    return { removed: removed.length, playlistEntries };
  });
  // Duplicate finder: groups of the same song (best copy first); merging keeps one copy and removes the
  // rest, moving playlist places, likes and play counts to the kept one.
  app.get('/api/duplicates', async () => {
    const statsAll = stats.all();
    return { groups: findDuplicates(library.browseTracks(), (id) => statsAll.get(id)) };
  });
  app.post('/api/duplicates/merge', async (req) => {
    const visible = (id: string) => Boolean(library.getTrack(id));
    const merges = cleanMerges((req.body as { merges?: unknown } | null)?.merges)
      .filter((m) => visible(m.keep))
      .map((m) => ({ keep: m.keep, remove: m.remove.filter(visible) }))
      .filter((m) => m.remove.length);
    const replace = new Map<string, string>();
    const liked = new Map(likes.list().tracks.map((t) => [t.trackId, t]));
    for (const m of merges) {
      for (const id of m.remove) replace.set(id, m.keep);
      const likedAt = m.remove.map((id) => liked.get(id)?.likedAt).filter((x): x is string => Boolean(x)).sort()[0];
      const keep = library.getTrack(m.keep)!;
      if (likedAt && !liked.has(m.keep)) likes.restore([{ trackId: keep.id, title: keep.title, artist: keep.artist, album: keep.album, likedAt }]);
      stats.put(m.keep, combineStats(stats.get(m.keep), m.remove.map((id) => stats.get(id))));
      stats.forget(m.remove);
    }
    const changed = playlists.replaceTracks(replace);
    const removed = library.removeTracks([...replace.keys()]);
    playlists.removeTracks(removed);
    likes.forget(removed);
    return { removed: removed.length, playlists: changed };
  });
  // Play counts, skips and ratings (every source; kept when a song is removed, so a restore keeps them).
  app.post('/api/stats', async (req) => stats.many(idsBody(req.body)));
  app.post('/api/stats/listen', async (req, reply) => {
    const b = (req.body ?? {}) as { trackId?: unknown; outcome?: unknown; info?: Partial<ListenInfo> };
    if (typeof b.trackId !== 'string' || !b.trackId) return reply.code(400).send({ error: 'trackId is required' });
    if (b.outcome !== 'play' && b.outcome !== 'skip') return reply.code(400).send({ error: 'outcome must be play or skip' });
    const out = stats.record(b.trackId, b.outcome);
    if (b.outcome === 'play') {
      const info = b.info && typeof b.info === 'object' ? b.info : {};
      const rec = makeListenRecord(b.trackId, { ...info, startedAt: Number(info.startedAt) || Date.now() }, library.getTrack(b.trackId));
      if (rec) listens.add(rec);
    }
    return out;
  });
  // Listening stats and yearly recaps, from listen_history (worked out on every read).
  app.get('/api/stats/listening', async (req, reply) => {
    const period = (req.query as { period?: string }).period ?? 'month';
    if (!isStatsPeriod(period)) return reply.code(400).send({ error: 'period must be week, month, year or all' });
    return listeningStats(listens.all(), period, (id) => library.getTrack(id));
  });
  app.get('/api/stats/recap/:year', async (req, reply) => {
    const year = Number((req.params as { year: string }).year);
    if (!Number.isInteger(year) || year < 1970 || year > 9999) return reply.code(400).send({ error: 'year must be a number' });
    return { recap: yearRecap(listens.all(), year, (id) => library.getTrack(id)) };
  });
  app.put('/api/stats/rating', async (req, reply) => {
    const b = (req.body ?? {}) as { trackId?: unknown; rating?: unknown };
    if (typeof b.trackId !== 'string' || !b.trackId) return reply.code(400).send({ error: 'trackId is required' });
    return stats.setRating(b.trackId, b.rating);
  });
  // Smart playlists: rules only; the songs are worked out from the library and play counts on every read.
  const smartInput = <T>(f: () => T) => {
    try { return f(); } catch (e) { throw Object.assign(e as Error, { statusCode: (e as { statusCode?: number }).statusCode ?? 400 }); }
  };
  app.get('/api/smart', async () => smart.list());
  // Endless radio: library songs like the last ones played (seeds), none already in the queue (exclude).
  app.post('/api/radio', async (req, reply) => {
    const b = (req.body ?? {}) as { seeds?: unknown; exclude?: unknown; count?: unknown };
    const seeds = Array.isArray(b.seeds) ? b.seeds.filter((t): t is Track => Boolean(t && typeof (t as Track).id === 'string')) : [];
    const exclude = Array.isArray(b.exclude) ? b.exclude.filter((x): x is string => typeof x === 'string') : [];
    if (typeof b.count !== 'number') return reply.code(400).send({ error: 'count required' });
    const statsAll = stats.all();
    const liked = new Set(likes.list().tracks.map((t) => t.trackId));
    return { tracks: radioFromLibrary(library.browseTracks(), seeds, exclude, b.count, (id) => statsAll.get(id), liked) };
  });
  app.get('/api/smart/:id', async (req, reply) => smart.get((req.params as { id: string }).id) ?? reply.code(404).send({ error: 'smart playlist not found' }));
  app.post('/api/smart', async (req) => smartInput(() => smart.create(req.body)));
  app.put('/api/smart/:id', async (req, reply) => smartInput(() => smart.update((req.params as { id: string }).id, req.body)) ?? reply.code(404).send({ error: 'smart playlist not found' }));
  app.delete('/api/smart/:id', async (req, reply) => smart.delete((req.params as { id: string }).id) ? { ok: true } : reply.code(404).send({ error: 'smart playlist not found' }));
  // Backups (merge only) and M3U playlists.
  app.get('/api/backup', async () => backup.export());
  app.post('/api/backup/merge', async (req) => {
    let file;
    try { file = parseBackup(JSON.stringify({ format: 'tunebridge-backup', version: 1, data: req.body })); }
    catch (e) { throw Object.assign(e as Error, { statusCode: 400 }); }
    return backup.merge(file.data);
  });
  app.post('/api/m3u/export', async (req, reply) => {
    const b = (req.body ?? {}) as { trackIds?: unknown; name?: unknown };
    const ids = idsBody({ trackIds: b.trackIds });
    reply.type('audio/x-mpegurl; charset=utf-8');
    return backup.m3u(ids, typeof b.name === 'string' ? b.name : 'Playlist');
  });
  app.post('/api/m3u/import', async (req, reply) => {
    const b = (req.body ?? {}) as { text?: unknown; name?: unknown };
    if (typeof b.text !== 'string' || !b.text.trim()) return reply.code(400).send({ error: 'text is required' });
    return backup.importM3U(b.text, typeof b.name === 'string' ? b.name : '');
  });
  // Liked songs and albums (every source).
  app.get('/api/likes', async () => likes.list());
  app.get('/api/likes/songs', async () => likes.songs());
  app.put('/api/likes/tracks', async (req) => likes.setTracks(idsBody(req.body), (req.body as { liked?: unknown }).liked !== false));
  app.put('/api/likes/tracks/restore', async (req, reply) => {
    const tracks = (req.body as { tracks?: unknown } | null)?.tracks;
    if (!Array.isArray(tracks)) return reply.code(400).send({ error: 'tracks must be an array' });
    return likes.restore(tracks);
  });
  app.put('/api/likes/albums/remove', async (req, reply) => {
    const keys = (req.body as { keys?: unknown } | null)?.keys;
    if (!Array.isArray(keys) || !keys.every((k) => typeof k === 'string')) return reply.code(400).send({ error: 'keys must be an array of strings' });
    return likes.removeAlbums(keys as string[]);
  });
  app.put('/api/likes/albums/restore', async (req, reply) => {
    const albums = (req.body as { albums?: unknown } | null)?.albums;
    if (!Array.isArray(albums)) return reply.code(400).send({ error: 'albums must be an array' });
    return likes.restoreAlbums(albums);
  });
  app.put('/api/likes/albums', async (req, reply) => {
    const b = (req.body ?? {}) as { album?: unknown; artist?: unknown; liked?: unknown };
    if (typeof b.album !== 'string' || typeof b.artist !== 'string') return reply.code(400).send({ error: 'album and artist are required' });
    return likes.setAlbum(b.album, b.artist, b.liked !== false);
  });
  app.get('/api/library/removed', async () => ({ tracks: library.listRemoved() }));
  app.post('/api/library/restore', async (req) => {
    const all = (req.body as { all?: unknown } | undefined)?.all === true;
    return { restored: library.restoreTracks(all ? null : idsBody(req.body)) };
  });
  // Delete removed songs for good: hidden forever, out of the Removed list, play counts gone (files aren't touched).
  app.post('/api/library/removed/delete', async (req) => {
    const all = (req.body as { all?: unknown } | undefined)?.all === true;
    const done = library.deleteRemoved(all ? null : idsBody(req.body));
    stats.forget(done);
    return { deleted: done.length, kept: 0 };
  });

  // ---------- tracks ----------
  const sourceOf = (s?: string) => (['all', 'local', 'streaming'].includes(s ?? '') ? s : 'all') as SourceFilter;
  const num = (s?: string) => (s ? Number(s) : undefined);
  const year = (s?: string) => { const n = s ? Number(s) : NaN; return Number.isInteger(n) ? n : undefined; };

  app.get<{ Querystring: { q?: string; source?: string; provider?: string; artist?: string; album?: string; albumArtist?: string; sort?: string; limit?: string; offset?: string } }>(
    '/api/tracks', async (req) => {
      const q = req.query;
      return library.query({
        q: q.q, source: sourceOf(q.source), providerId: q.provider || undefined, artist: q.artist || undefined, album: q.album || undefined,
        albumArtist: q.albumArtist || undefined, sort: cleanTrackSort(q.sort), limit: num(q.limit), offset: num(q.offset),
      });
    });

  // Albums and artists are summarized from the visible songs by the same core function the phone app uses.
  app.get<{ Querystring: { q?: string; artist?: string; genre?: string; yearFrom?: string; yearTo?: string; source?: string; sort?: string; limit?: string; offset?: string } }>('/api/albums', async (req) => {
    const q = req.query;
    return summarizeAlbums(library.browseTracks(), {
      q: q.q, artist: q.artist || undefined, genre: q.genre || undefined, yearFrom: year(q.yearFrom), yearTo: year(q.yearTo),
      source: sourceOf(q.source), sort: q.sort === 'recent' ? 'recent' : 'name', limit: num(q.limit), offset: num(q.offset),
    });
  });
  // Folders of local songs, relative to MUSIC_DIR ("/"-separated); switched-off folders hide their songs from every read.
  const folderFiles = (includeExcluded = false): FolderFile[] => library.localFiles(includeExcluded).flatMap(({ track, path: p }) => {
    const rel = path.relative(config.musicDir, p);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return [];
    return [{ track, folder: folderOfFile(rel.split(path.sep).join('/')) }];
  });
  app.get<{ Querystring: { path?: string } }>('/api/folders', async (req) => browseFolder(folderFiles(), req.query.path ?? ''));
  app.get<{ Querystring: { path?: string } }>('/api/folders/tracks', async (req) => ({ tracks: folderTracks(folderFiles(), req.query.path ?? '') }));
  app.get('/api/folders/all', async () => {
    const excluded = library.excludedFolders();
    return { folders: listMusicFolders(folderFiles(true), excluded), excluded };
  });
  app.put('/api/folders/excluded', async (req, reply) => {
    const b = (req.body ?? {}) as { path?: unknown; excluded?: unknown };
    if (typeof b.path !== 'string' || typeof b.excluded !== 'boolean') return reply.code(400).send({ error: 'path (string) and excluded (boolean) are required' });
    const p = cleanFolder(b.path);
    if (!p) return reply.code(400).send({ error: 'the top music folder can\'t be switched off' });
    const cur = library.excludedFolders();
    const next = b.excluded ? cleanExcluded([...cur, p]) : cur.filter((x) => !inFolders(x, [p]) && !inFolders(p, [x]));
    library.setExcludedFolders(next.map((folder) => ({ folder, prefix: path.join(config.musicDir, ...folder.split('/')) + path.sep })));
    return { excluded: next };
  });
  app.get<{ Querystring: { q?: string; source?: string } }>('/api/genres', async (req) =>
    summarizeGenres(library.browseTracks(), { q: req.query.q, source: sourceOf(req.query.source) }));
  app.get<{ Querystring: { source?: string } }>('/api/years', async (req) =>
    summarizeYears(library.browseTracks(), { source: sourceOf(req.query.source) }));
  app.get<{ Querystring: { artist?: string; genre?: string; yearFrom?: string; yearTo?: string; source?: string } }>('/api/browse/songs', async (req) => {
    const q = req.query;
    return { tracks: browseSongs(library.browseTracks(), {
      artist: q.artist || undefined, genre: q.genre || undefined, yearFrom: year(q.yearFrom), yearTo: year(q.yearTo), source: sourceOf(q.source),
    }) };
  });
  // The songs that make up selected albums/artists (or all the list shows), e.g. to remove them.
  app.post('/api/library/browse-ids', async (req, reply) => {
    const b = (req.body ?? {}) as { kind?: unknown; keys?: unknown; q?: unknown; source?: unknown };
    if (b.kind !== 'albums' && b.kind !== 'artists') return reply.code(400).send({ error: 'kind must be albums or artists' });
    if (b.keys !== undefined && (!Array.isArray(b.keys) || !b.keys.every((k) => typeof k === 'string'))) return reply.code(400).send({ error: 'keys must be an array of strings' });
    return { trackIds: browseTrackIds(library.browseTracks(), {
      kind: b.kind, keys: b.keys as string[] | undefined, q: typeof b.q === 'string' ? b.q : undefined, source: sourceOf(typeof b.source === 'string' ? b.source : undefined),
    }) };
  });
  // Artist page extras: bio + photo (English Wikipedia), facts and discography (MusicBrainz), cached for 30 days.
  app.get<{ Querystring: { name?: string } }>('/api/artists/info', async (req) => artistInfo.get(req.query.name ?? ''));
  // "Fans also like": related artists and some of their popular songs (Deezer), cached for 30 days.
  app.get<{ Querystring: { name?: string } }>('/api/artists/similar', async (req) => similar.get(req.query.name ?? ''));
  app.get<{ Querystring: { q?: string; source?: string; limit?: string; offset?: string } }>('/api/artists', async (req) => {
    const q = req.query;
    return summarizeArtists(library.browseTracks(), { q: q.q, source: sourceOf(q.source), limit: num(q.limit), offset: num(q.offset) });
  });

  const lookup = (id: string) => {
    let parsed;
    try { parsed = parseTrackId(id); } catch { throw Object.assign(new Error('invalid track id'), { statusCode: 400 }); }
    const track = library.getTrack(id);
    const provider = providers.get(parsed.providerId);
    if (!track) throw Object.assign(new Error('track not found'), { statusCode: 404 });
    if (!provider) throw Object.assign(new Error(`provider "${parsed.providerId}" is not configured`), { statusCode: 503 });
    return { track, provider };
  };

  app.get<{ Params: { id: string } }>('/api/tracks/:id', async (req) => lookup(req.params.id).track);

  const streamHandler = async (req: any, reply: any) => {
    const { track, provider } = lookup(req.params.id);
    const src = await provider.resolveStream(track.sourceId);
    return sendStream(req, reply, src);
  };
  // Explicit HEAD so we can answer without reading/proxying the body.
  app.route({ method: ['GET', 'HEAD'], url: '/api/tracks/:id/stream', exposeHeadRoute: false, handler: streamHandler });

  app.get<{ Params: { id: string }; Querystring: { size?: string } }>('/api/tracks/:id/artwork', async (req, reply) => {
    const { track, provider } = lookup(req.params.id);
    const rec = library.getRecord(track.id);
    const own = rec?.artwork_hash || rec?.artwork_ref
      ? await provider.getArtwork(track.sourceId, { size: Number(req.query.size) || 300, artworkRef: rec?.artwork_ref }).catch(() => null)
      : null;
    const img = own ?? (rec?.fetched_hash ? library.getArtwork(rec.fetched_hash) : null);
    if (!img) return reply.code(404).send({ error: 'no artwork' });
    return reply.type(img.mime).header('Cache-Control', 'public, max-age=86400').send(Buffer.from(img.data));
  });

  // ---------- editing a local song's tags (written into the file itself) ----------
  const editable = (id: string) => {
    const { track, provider } = lookup(id);
    if (!provider.editTags || !provider.resetTags) throw Object.assign(new Error('only local songs can be edited'), { statusCode: 400 });
    return { track, provider: provider as Required<Pick<typeof provider, 'editTags' | 'resetTags'>> & typeof provider };
  };
  // Lyrics: the song's own (.lrc or tags), else LRCLIB (FETCH_LYRICS), cached.
  app.get<{ Params: { id: string } }>('/api/tracks/:id/lyrics', async (req) => {
    const { track, provider } = lookup(req.params.id);
    return lyricsService.get(track, provider);
  });
  // Fixing wrong lyrics: search LRCLIB, keep a pick (or your own) per song, move synced lyrics earlier/later.
  app.get<{ Querystring: { title?: string; artist?: string; duration?: string } }>('/api/lyrics/search', async (req) => {
    const duration = Number(req.query.duration);
    try {
      return { results: await lyricsService.search({ title: req.query.title ?? '', artist: req.query.artist ?? '', durationSec: Number.isFinite(duration) && duration > 0 ? duration : null }) };
    } catch (e) {
      throw Object.assign(new Error(`Couldn't search for lyrics: ${(e as Error).message}`), { statusCode: 502 });
    }
  });
  app.put<{ Params: { id: string }; Body: { pick?: unknown } }>('/api/tracks/:id/lyrics/pick', async (req) => {
    const { track, provider } = lookup(req.params.id);
    return lyricsService.pick(track, provider, req.body?.pick ?? null);
  });
  app.put<{ Params: { id: string }; Body: { offset?: number } }>('/api/tracks/:id/lyrics/offset', async (req) => {
    const { track, provider } = lookup(req.params.id);
    return lyricsService.setOffset(track, provider, Number(req.body?.offset ?? 0));
  });
  app.get<{ Params: { id: string } }>('/api/tracks/:id/tags', async (req) => {
    const { track } = lookup(req.params.id);
    const p = providers.get(track.providerId);
    return { editable: Boolean(p?.editTags), original: library.getTagOriginal(track.id) };
  });
  app.put<{ Params: { id: string } }>('/api/tracks/:id/tags', async (req) => {
    const { track, provider } = editable(req.params.id);
    let tags;
    try { tags = cleanTags(req.body); } catch (e) { throw Object.assign(new Error((e as Error).message), { statusCode: 400 }); }
    await provider.editTags(track.sourceId, tags);
    return lookup(track.id).track;
  });
  app.delete<{ Params: { id: string } }>('/api/tracks/:id/tags', async (req) => {
    const { track, provider } = editable(req.params.id);
    await provider.resetTags(track.sourceId);
    return lookup(track.id).track;
  });

  // ---------- playlists ----------
  const pid = (raw: string) => {
    const n = Number(raw);
    if (!Number.isInteger(n) || n <= 0) throw Object.assign(new Error('invalid playlist id'), { statusCode: 400 });
    return n;
  };
  const found = <T>(v: T | null): T => { if (!v) throw Object.assign(new Error('playlist not found'), { statusCode: 404 }); return v; };
  const nameOf = (body: unknown) => {
    const name = (body as { name?: unknown })?.name;
    if (typeof name !== 'string' || !name.trim()) throw Object.assign(new Error('name is required'), { statusCode: 400 });
    return name.slice(0, 200);
  };

  app.get('/api/playlists', async () => ({ playlists: playlists.list() }));
  app.post('/api/playlists', async (req, reply) => reply.code(201).send(playlists.create(nameOf(req.body), idsBody(req.body))));
  app.get<{ Params: { id: string } }>('/api/playlists/:id', async (req) => found(playlists.get(pid(req.params.id))));
  app.patch<{ Params: { id: string } }>('/api/playlists/:id', async (req) => found(playlists.rename(pid(req.params.id), nameOf(req.body))));
  app.put<{ Params: { id: string } }>('/api/playlists/:id/entries', async (req) => found(playlists.setEntries(pid(req.params.id), idsBody(req.body))));
  app.put<{ Params: { id: string } }>('/api/playlists/:id/entries/restore', async (req, reply) => {
    const entries = (req.body as { entries?: unknown } | null)?.entries;
    if (!Array.isArray(entries)) return reply.code(400).send({ error: 'entries must be an array' });
    return found(playlists.restoreEntries(pid(req.params.id), entries));
  });
  app.post<{ Params: { id: string } }>('/api/playlists/:id/entries', async (req) => found(playlists.append(pid(req.params.id), idsBody(req.body))));
  app.delete<{ Params: { id: string; pos: string } }>('/api/playlists/:id/entries/:pos', async (req) => found(playlists.removeAt(pid(req.params.id), Number(req.params.pos))));
  app.delete<{ Params: { id: string } }>('/api/playlists/:id', async (req, reply) => { found(playlists.delete(pid(req.params.id)) || null); return reply.code(204).send(); });

  // ---------- production: serve built UI ----------
  if (config.webDist && fs.existsSync(path.join(config.webDist, 'index.html'))) {
    // wildcard: true resolves files per request, so rebuilding the UI (new hashed asset names)
    // works without restarting the server.
    await app.register(fastifyStatic, { root: config.webDist, wildcard: true, index: false });
    app.get('/', (_req, reply) => reply.sendFile('index.html'));
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'not found' });
      return reply.sendFile('index.html');
    });
  }

  return app;
}

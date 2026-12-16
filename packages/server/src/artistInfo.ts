import { ArtistInfoClient, ArtistInfoService, DeezerClient, SimilarService, type ArtistInfoClientOptions, type DeezerClientOptions, type LookupStore } from '@ump/core';
import type { DB } from './db';

/** Artist pages' bio, facts and discography, kept in artist_info by name key (refreshed after 30 days). */
export function createArtistInfoService(db: DB, opts: { online: boolean; client?: ArtistInfoClientOptions; now?: () => number }) {
  return new ArtistInfoService({
    client: new ArtistInfoClient({ userAgent: 'Tunebridge/1.0 (https://github.com/TheGomTor/Unified-Music-Player)', ...opts.client }),
    now: opts.now,
    blocked: () => (opts.online ? null : 'Artist info lookups are off (FETCH_ARTIST_INFO=false)'),
    store: tableStore(db, ''),
  });
}

/** "Fans also like" from Deezer, kept in the same table under `similar:<name key>`; FETCH_ARTIST_INFO covers it too. */
export function createSimilarService(db: DB, opts: { online: boolean; client?: DeezerClientOptions; now?: () => number }) {
  return new SimilarService({
    client: new DeezerClient(opts.client),
    now: opts.now,
    blocked: () => (opts.online ? null : 'Artist info lookups are off (FETCH_ARTIST_INFO=false)'),
    store: tableStore(db, 'similar:'),
  });
}

function tableStore<T>(db: DB, prefix: string): LookupStore<T> {
  return {
    async get(key) {
      const r = db.prepare('SELECT data FROM artist_info WHERE key = ?').get(prefix + key) as { data: string } | undefined;
      if (!r) return null;
      try { return JSON.parse(r.data); } catch { return null; }
    },
    async set(key, record) {
      db.prepare('INSERT INTO artist_info (key, data) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET data = excluded.data').run(prefix + key, JSON.stringify(record));
    },
  };
}

import { ArtistInfoClient, ArtistInfoService, type ArtistInfoClientOptions, type ArtistInfoRecord } from '@ump/core';
import type { DB } from './db';

/** Artist pages' bio, facts and discography, kept in artist_info by name key (refreshed after 30 days). */
export function createArtistInfoService(db: DB, opts: { online: boolean; client?: ArtistInfoClientOptions; now?: () => number }) {
  return new ArtistInfoService({
    client: new ArtistInfoClient({ userAgent: 'Tunebridge/1.0 (https://github.com/TheGomTor/Unified-Music-Player)', ...opts.client }),
    now: opts.now,
    blocked: () => (opts.online ? null : 'Artist info lookups are off (FETCH_ARTIST_INFO=false)'),
    store: {
      async get(key) {
        const r = db.prepare('SELECT data FROM artist_info WHERE key = ?').get(key) as { data: string } | undefined;
        if (!r) return null;
        try { return JSON.parse(r.data) as ArtistInfoRecord; } catch { return null; }
      },
      async set(key, record) {
        db.prepare('INSERT INTO artist_info (key, data) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET data = excluded.data').run(key, JSON.stringify(record));
      },
    },
  });
}

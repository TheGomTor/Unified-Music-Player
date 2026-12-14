import { cleanRating, type ListenOutcome, type TrackStats } from '@ump/core';
import type { DB } from './db';

const toStats = (r: any): TrackStats => ({ plays: r.plays, skips: r.skips, lastPlayed: r.last_played ?? null, rating: r.rating });

/** Play counts, skips and ratings (track_stats), the server side of core StatsStore. */
export class StatsRepository {
  constructor(private db: DB, private now = () => new Date().toISOString()) {}

  get(id: string): TrackStats {
    const r = this.db.prepare('SELECT * FROM track_stats WHERE track_id = ?').get(id);
    return r ? toStats(r) : { plays: 0, skips: 0, lastPlayed: null, rating: 0 };
  }

  /** Every song that has stats. */
  all(): Map<string, TrackStats> {
    const out = new Map<string, TrackStats>();
    for (const r of this.db.prepare('SELECT * FROM track_stats').all()) out.set((r as any).track_id, toStats(r));
    return out;
  }

  /** Songs without stats are left out. */
  many(ids: string[]): Record<string, TrackStats> {
    const out: Record<string, TrackStats> = {};
    const stmt = this.db.prepare('SELECT * FROM track_stats WHERE track_id = ?');
    for (const id of new Set(ids)) { const r = stmt.get(id); if (r) out[id] = toStats(r); }
    return out;
  }

  record(id: string, outcome: ListenOutcome): TrackStats {
    if (outcome === 'play') {
      this.db.prepare(`INSERT INTO track_stats(track_id, plays, last_played) VALUES (?, 1, ?)
        ON CONFLICT(track_id) DO UPDATE SET plays = plays + 1, last_played = excluded.last_played`).run(id, this.now());
    } else {
      this.db.prepare(`INSERT INTO track_stats(track_id, skips) VALUES (?, 1)
        ON CONFLICT(track_id) DO UPDATE SET skips = skips + 1`).run(id);
    }
    return this.get(id);
  }

  setRating(id: string, rating: unknown): TrackStats {
    const r = cleanRating(rating);
    this.db.prepare(`INSERT INTO track_stats(track_id, rating) VALUES (?, ?)
      ON CONFLICT(track_id) DO UPDATE SET rating = excluded.rating`).run(id, r);
    // Like core StatsStore: a song with nothing left is dropped.
    this.db.prepare(`DELETE FROM track_stats WHERE track_id = ? AND plays = 0 AND skips = 0 AND rating = 0 AND last_played IS NULL`).run(id);
    return this.get(id);
  }

  /** Sets a song's stats as given (restoring a backup). */
  put(id: string, s: TrackStats) {
    this.db.prepare(`INSERT INTO track_stats(track_id, plays, skips, last_played, rating) VALUES (?,?,?,?,?)
      ON CONFLICT(track_id) DO UPDATE SET plays = excluded.plays, skips = excluded.skips, last_played = excluded.last_played, rating = excluded.rating`)
      .run(id, s.plays, s.skips, s.lastPlayed, cleanRating(s.rating));
  }

  forget(ids: string[]) {
    const del = this.db.prepare('DELETE FROM track_stats WHERE track_id = ?');
    for (const id of ids) del.run(id);
  }
}

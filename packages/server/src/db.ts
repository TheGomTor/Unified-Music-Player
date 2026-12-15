import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

/**
 * SQLite storage via Node's built-in `node:sqlite` (no native addon to compile).
 *
 * One `tracks` table holds the catalog for *every* provider (local files are written by the
 * scanner, streaming catalogs by their provider's sync), so "All / Local / Streaming" browsing
 * and FTS5 search are single indexed queries.
 */
const SCHEMA_VERSION = 14;

const MIGRATIONS: Record<number, string> = {
  1: `
    CREATE TABLE tracks (
      id            TEXT PRIMARY KEY,           -- "<providerId>:<sourceId>"
      provider_id   TEXT NOT NULL,
      source_id     TEXT NOT NULL,
      kind          TEXT NOT NULL CHECK (kind IN ('local','streaming')),
      title         TEXT NOT NULL,
      artist        TEXT NOT NULL,
      album         TEXT NOT NULL,
      album_artist  TEXT,
      track_no      INTEGER,
      disc_no       INTEGER,
      year          INTEGER,
      genre         TEXT,
      duration_sec  REAL,
      format        TEXT,
      artwork_hash  TEXT,                       -- local: key into artwork table
      artwork_ref   TEXT,                       -- streaming: provider-specific cover id
      path          TEXT,                       -- local only, absolute
      mtime_ms      INTEGER,
      size          INTEGER,
      scan_gen      INTEGER NOT NULL DEFAULT 0, -- last scan/sync generation that saw this row
      added_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE INDEX tracks_provider ON tracks(provider_id, scan_gen);
    CREATE INDEX tracks_kind_sort ON tracks(kind, artist COLLATE NOCASE, album COLLATE NOCASE, disc_no, track_no);
    CREATE UNIQUE INDEX tracks_path ON tracks(path) WHERE path IS NOT NULL;

    CREATE VIRTUAL TABLE tracks_fts USING fts5(
      title, artist, album, album_artist, genre,
      content='tracks', content_rowid='rowid',
      tokenize='unicode61 remove_diacritics 2'
    );
    CREATE TRIGGER tracks_ai AFTER INSERT ON tracks BEGIN
      INSERT INTO tracks_fts(rowid, title, artist, album, album_artist, genre)
      VALUES (new.rowid, new.title, new.artist, new.album, new.album_artist, new.genre);
    END;
    CREATE TRIGGER tracks_ad AFTER DELETE ON tracks BEGIN
      INSERT INTO tracks_fts(tracks_fts, rowid, title, artist, album, album_artist, genre)
      VALUES ('delete', old.rowid, old.title, old.artist, old.album, old.album_artist, old.genre);
    END;
    CREATE TRIGGER tracks_au AFTER UPDATE OF title, artist, album, album_artist, genre ON tracks BEGIN
      INSERT INTO tracks_fts(tracks_fts, rowid, title, artist, album, album_artist, genre)
      VALUES ('delete', old.rowid, old.title, old.artist, old.album, old.album_artist, old.genre);
      INSERT INTO tracks_fts(rowid, title, artist, album, album_artist, genre)
      VALUES (new.rowid, new.title, new.artist, new.album, new.album_artist, new.genre);
    END;

    CREATE TABLE artwork (
      hash  TEXT PRIMARY KEY,
      mime  TEXT NOT NULL,
      data  BLOB NOT NULL
    );

    CREATE TABLE playlists (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      name        TEXT NOT NULL,
      created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    -- Entries reference tracks by global id WITHOUT a foreign key: a playlist keeps
    -- streaming/removed tracks even when their source is offline, and shows them as unavailable.
    CREATE TABLE playlist_entries (
      playlist_id     INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
      position        INTEGER NOT NULL,
      track_id        TEXT NOT NULL,
      title_snapshot  TEXT,
      artist_snapshot TEXT,
      PRIMARY KEY (playlist_id, position)
    );

    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `,
  // Songs the user removed from the library. Kept apart from `tracks` so syncs and rescans,
  // which rewrite and prune `tracks`, can never bring them back; only a restore deletes the row.
  2: `
    CREATE TABLE removed_tracks (
      id          TEXT PRIMARY KEY,
      provider_id TEXT NOT NULL,
      kind        TEXT NOT NULL,
      title       TEXT NOT NULL,
      artist      TEXT NOT NULL,
      album       TEXT NOT NULL,
      removed_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
  `,
  // A song's tags as they were in the file before the user first edited them, so
  // "Reset to original" can write them back. Deleted on reset.
  3: `
    CREATE TABLE tag_originals (
      id        TEXT PRIMARY KEY,
      title     TEXT NOT NULL,
      artist    TEXT NOT NULL,
      album     TEXT NOT NULL,
      edited_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
  `,
  // Downloaded cover art (MusicBrainz / Cover Art Archive) for songs that have none. Kept apart
  // from `tracks` so scans and syncs don't wipe it; the image itself lives in `artwork`.
  4: `
    CREATE TABLE art_lookups (
      key          TEXT PRIMARY KEY,
      status       TEXT NOT NULL,
      artwork_hash TEXT,
      checked_at   TEXT NOT NULL
    );
    CREATE TABLE track_art (
      track_id     TEXT PRIMARY KEY,
      artwork_hash TEXT NOT NULL
    );
  `,
  // "Liked" songs and albums from every source. Songs keep a snapshot so they still show while
  // their source is offline; albums are keyed like browse albums (core albumKey).
  5: `
    CREATE TABLE liked_tracks (
      track_id TEXT PRIMARY KEY,
      title    TEXT NOT NULL,
      artist   TEXT NOT NULL,
      album    TEXT NOT NULL,
      liked_at TEXT NOT NULL
    );
    CREATE TABLE liked_albums (
      key      TEXT PRIMARY KEY,
      album    TEXT NOT NULL,
      artist   TEXT NOT NULL,
      liked_at TEXT NOT NULL
    );
  `,
  // ReplayGain track gain (dB) for volume levelling.
  6: `ALTER TABLE tracks ADD COLUMN replay_gain_db REAL;`,
  // Play counts, skips and 1–5 star ratings (every source, by global id; kept when a song is removed).
  7: `
    CREATE TABLE track_stats (
      track_id    TEXT PRIMARY KEY,
      plays       INTEGER NOT NULL DEFAULT 0,
      skips       INTEGER NOT NULL DEFAULT 0,
      last_played TEXT,
      rating      INTEGER NOT NULL DEFAULT 0
    );
  `,
  // Lyrics looked up online (LRCLIB), or that none were found (core LyricsCacheEntry as JSON). File lyrics aren't cached.
  8: `
    CREATE TABLE lyrics_cache (
      track_id TEXT PRIMARY KEY,
      data     TEXT NOT NULL
    );
  `,
  // Smart playlists: core SmartStore as JSON in one row (only the rules; songs are worked out on every read).
  9: `
    CREATE TABLE smart_store (
      id   INTEGER PRIMARY KEY CHECK (id = 1),
      data TEXT NOT NULL
    );
  `,
  // Music folders the user switched off: folder relative to MUSIC_DIR, prefix = absolute path + separator.
  10: `
    CREATE TABLE excluded_folders (
      folder TEXT PRIMARY KEY,
      prefix TEXT NOT NULL
    );
  `,
  // Listening history (stats page, yearly recap): one row per counted play, with a snapshot of the song.
  11: `
    CREATE TABLE listen_history (
      id       INTEGER PRIMARY KEY,
      track_id TEXT NOT NULL,
      at       INTEGER NOT NULL,
      seconds  INTEGER NOT NULL,
      title    TEXT NOT NULL,
      artist   TEXT NOT NULL,
      album    TEXT
    );
    CREATE INDEX listen_history_at ON listen_history(at);
  `,
  12: `
    ALTER TABLE removed_tracks ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0;
  `,
  13: `
    CREATE TABLE lyrics_fix (
      track_id TEXT PRIMARY KEY,
      data     TEXT NOT NULL
    );
  `,
  14: `
    CREATE TABLE artist_info (
      key  TEXT PRIMARY KEY,
      data TEXT NOT NULL
    );
  `,
};

export type DB = DatabaseSync;

export function openDatabase(dbPath: string): DB {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;');
  migrate(db);
  return db;
}

function migrate(db: DB) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)');
  const row = db.prepare('SELECT version FROM schema_version').get() as { version: number } | undefined;
  let v = row?.version ?? 0;
  if (!row) db.prepare('INSERT INTO schema_version (version) VALUES (0)').run();
  while (v < SCHEMA_VERSION) {
    v += 1;
    transaction(db, () => {
      db.exec(MIGRATIONS[v]);
      db.prepare('UPDATE schema_version SET version = ?').run(v);
    });
  }
}

/** Run fn inside a transaction (node:sqlite has no built-in helper). Not re-entrant. */
export function transaction<T>(db: DB, fn: () => T): T {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

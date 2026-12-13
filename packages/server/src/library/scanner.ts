import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseFile, selectCover } from 'music-metadata';
import { AUDIO_EXTENSIONS } from '@ump/core';
import type { CatalogRecord, LibraryRepository } from './repository';

export interface ScanResult {
  root: string;
  filesSeen: number;
  added: number;
  updated: number;
  unchanged: number;
  removed: number;
  errors: { path: string; error: string }[];
  durationMs: number;
}

export interface ScanProgress { phase: 'walking' | 'parsing' | 'done'; processed: number; total: number }

const AUDIO_EXT = new Set<string>(AUDIO_EXTENSIONS);
const FOLDER_ART = ['cover', 'folder', 'front', 'album', 'albumart'];
const IMAGE_MIME: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

export function isAudioFile(p: string): boolean {
  return AUDIO_EXT.has(path.extname(p).toLowerCase());
}

/** Stable, path-derived source id so ids survive rescans and DB rebuilds. */
export function localSourceId(root: string, absPath: string): string {
  const rel = path.relative(root, absPath).split(path.sep).join('/');
  return crypto.createHash('sha1').update(rel).digest('hex').slice(0, 20);
}

/** Recursively list audio files, skipping hidden entries and symlink loops. */
export async function walkAudioFiles(root: string): Promise<string[]> {
  const out: string[] = [];
  const visited = new Set<string>();
  async function walk(dir: string) {
    let real: string;
    try { real = await fs.realpath(dir); } catch { return; }
    if (visited.has(real)) return;
    visited.add(real);
    let entries: import('node:fs').Dirent[];
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      let isDir = e.isDirectory();
      let isFile = e.isFile();
      if (e.isSymbolicLink()) {
        try { const st = await fs.stat(full); isDir = st.isDirectory(); isFile = st.isFile(); } catch { continue; }
      }
      if (isDir) await walk(full);
      else if (isFile && isAudioFile(e.name)) out.push(full);
    }
  }
  await walk(root);
  return out.sort();
}

function firstNum(n: number | null | undefined): number | null {
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

/** Fallback metadata from the path when tags are missing: ".../Artist/Album/03 - Title.mp3". */
export function metadataFromPath(root: string, absPath: string) {
  const base = path.basename(absPath, path.extname(absPath));
  const m = base.match(/^(\d{1,3})\s*[-._ ]\s*(.+)$/);
  const parts = path.relative(root, absPath).split(path.sep);
  return {
    title: (m ? m[2] : base).trim() || base,
    trackNo: m ? Number(m[1]) : null,
    album: parts.length >= 2 ? parts[parts.length - 2] : 'Unknown Album',
    artist: parts.length >= 3 ? parts[parts.length - 3] : 'Unknown Artist',
  };
}

async function folderArt(dir: string, cache: Map<string, { mime: string; data: Buffer } | null>) {
  if (cache.has(dir)) return cache.get(dir)!;
  let found: { mime: string; data: Buffer } | null = null;
  try {
    const names = await fs.readdir(dir);
    const pick = names.find((n) => {
      const ext = path.extname(n).toLowerCase();
      return IMAGE_MIME[ext] && FOLDER_ART.includes(path.basename(n, path.extname(n)).toLowerCase());
    });
    if (pick) found = { mime: IMAGE_MIME[path.extname(pick).toLowerCase()], data: await fs.readFile(path.join(dir, pick)) };
  } catch { /* ignore */ }
  cache.set(dir, found);
  return found;
}

export async function readTrackRecord(
  root: string, absPath: string, providerId: string,
  repo: LibraryRepository, artCache: Map<string, { mime: string; data: Buffer } | null>,
): Promise<CatalogRecord> {
  const st = await fs.stat(absPath);
  const fallback = metadataFromPath(root, absPath);
  const ext = path.extname(absPath).slice(1).toLowerCase();
  const meta = await parseFile(absPath, { duration: true, skipCovers: false });
  const c = meta.common;

  let artworkHash: string | null = null;
  const pic = selectCover(c.picture);
  const art = pic ? { mime: pic.format.startsWith('image/') ? pic.format : `image/${pic.format}`, data: pic.data } : await folderArt(path.dirname(absPath), artCache);
  if (art && art.data.length > 0) {
    artworkHash = crypto.createHash('sha1').update(art.data).digest('hex');
    repo.putArtwork(artworkHash, art.mime, art.data);
  }

  const durationSec = firstNum(meta.format.duration);
  return {
    providerId,
    sourceId: localSourceId(root, absPath),
    kind: 'local',
    title: c.title?.trim() || fallback.title,
    artist: c.artist?.trim() || c.albumArtist?.trim() || fallback.artist,
    album: c.album?.trim() || fallback.album,
    albumArtist: c.albumArtist?.trim() || null,
    trackNo: firstNum(c.trackNumber) ?? fallback.trackNo,
    discNo: firstNum(c.discNumber),
    year: firstNum(c.year),
    genre: c.genres?.[0]?.trim() || null,
    durationSec: durationSec != null ? Math.round(durationSec * 1000) / 1000 : null,
    format: ext === 'mp4' ? 'm4a' : ext,
    replayGainDb: typeof c.replayGainTrackGain?.dB === 'number' && Number.isFinite(c.replayGainTrackGain.dB) ? Math.round(c.replayGainTrackGain.dB * 100) / 100 : null,
    artworkHash,
    path: absPath,
    mtimeMs: Math.floor(st.mtimeMs),
    size: st.size,
  };
}

/**
 * Incremental scan: files whose (mtime, size) match the index are skipped,
 * changed/new files are (re)parsed, and rows for vanished files are pruned.
 */
export async function scanLibrary(opts: {
  root: string;
  repo: LibraryRepository;
  providerId?: string;
  concurrency?: number;
  onProgress?: (p: ScanProgress) => void;
}): Promise<ScanResult> {
  const t0 = Date.now();
  const providerId = opts.providerId ?? 'local';
  const root = path.resolve(opts.root);
  const res: Omit<ScanResult, 'durationMs'> = { root, filesSeen: 0, added: 0, updated: 0, unchanged: 0, removed: 0, errors: [] };

  try {
    const st = await fs.stat(root);
    if (!st.isDirectory()) throw new Error('not a directory');
  } catch (e) {
    // Don't wipe the index because a drive is temporarily unmounted.
    res.errors.push({ path: root, error: `music directory unavailable: ${(e as Error).message}` });
    return { ...res, durationMs: Date.now() - t0 };
  }

  opts.onProgress?.({ phase: 'walking', processed: 0, total: 0 });
  const files = await walkAudioFiles(root);
  res.filesSeen = files.length;
  const known = opts.repo.localFingerprints(providerId);
  const gen = opts.repo.nextGeneration(providerId);

  const unchanged: string[] = [];
  const todo: string[] = [];
  for (const f of files) {
    const k = known.get(f);
    if (k) {
      try {
        const st = await fs.stat(f);
        if (Math.floor(st.mtimeMs) === k.mtimeMs && st.size === k.size) { unchanged.push(k.id); continue; }
      } catch { continue; }
    }
    todo.push(f);
  }
  opts.repo.touch(unchanged, gen);
  res.unchanged = unchanged.length;

  const artCache = new Map<string, { mime: string; data: Buffer } | null>();
  const batch: CatalogRecord[] = [];
  let processed = 0;
  let idx = 0;
  const worker = async () => {
    while (idx < todo.length) {
      const f = todo[idx++];
      try {
        const rec = await readTrackRecord(root, f, providerId, opts.repo, artCache);
        batch.push(rec);
        if (known.has(f)) res.updated++; else res.added++;
      } catch (e) {
        res.errors.push({ path: f, error: (e as Error).message });
      }
      processed++;
      if (batch.length >= 200) opts.repo.upsertMany(batch.splice(0), gen);
      opts.onProgress?.({ phase: 'parsing', processed, total: todo.length });
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? 4) }, worker));
  opts.repo.upsertMany(batch, gen);

  res.removed = opts.repo.prune(providerId, gen);
  opts.onProgress?.({ phase: 'done', processed, total: todo.length });
  return { ...res, durationMs: Date.now() - t0 };
}

import fs from 'node:fs/promises';
import path from 'node:path';
import type { LibraryRepository } from '../library/repository';
import { readTrackRecord, scanLibrary, type ScanProgress } from '../library/scanner';
import { readFileLyrics, readFileTags, writeFileTags, type TagFields } from '../library/tags';
import { MIME_BY_EXT, ProviderError, type Artwork, type MusicProvider, type ProviderStatus, type RefreshResult, type StreamSource } from './types';

export class LocalFileProvider implements MusicProvider {
  readonly id = 'local';
  readonly kind = 'local' as const;
  readonly displayName = 'Local files';
  onProgress?: (p: ScanProgress) => void;

  constructor(private root: string, private repo: LibraryRepository) {}

  async status(): Promise<ProviderStatus> {
    try {
      const st = await fs.stat(this.root);
      return st.isDirectory() ? { available: true, message: this.root } : { available: false, message: `${this.root} is not a directory` };
    } catch {
      return { available: false, message: `MUSIC_DIR not found: ${this.root}` };
    }
  }

  async refresh(repo: LibraryRepository = this.repo): Promise<RefreshResult> {
    const r = await scanLibrary({ root: this.root, repo, providerId: this.id, onProgress: this.onProgress });
    return {
      providerId: this.id, added: r.added, updated: r.updated, removed: r.removed,
      total: r.added + r.updated + r.unchanged,
      errors: r.errors.map((e) => `${e.path}: ${e.error}`), durationMs: r.durationMs,
    };
  }

  private record(sourceId: string) {
    const rec = this.repo.getRecord(`${this.id}:${sourceId}`);
    if (!rec?.path) throw new ProviderError('track not in library', 404);
    // Defence in depth: only ever serve files under the configured music root.
    const rel = path.relative(this.root, rec.path);
    if (rel.startsWith('..') || path.isAbsolute(rel)) throw new ProviderError('path outside music directory', 403);
    return rec;
  }

  async resolveStream(sourceId: string): Promise<StreamSource> {
    const rec = this.record(sourceId);
    try { await fs.access(rec.path!); } catch { throw new ProviderError('file no longer exists; rescan the library', 404); }
    const ext = path.extname(rec.path!).slice(1).toLowerCase();
    return { type: 'file', path: rec.path!, mimeType: MIME_BY_EXT[ext] ?? 'application/octet-stream' };
  }

  /** A .lrc file with the same name next to the song wins over lyrics in its tags. */
  async readLyrics(sourceId: string): Promise<{ text: string; source: 'lrc' | 'file' } | null> {
    const rec = this.record(sourceId);
    const lrc = rec.path!.replace(/\.[^./\\]+$/, '') + '.lrc';
    try {
      const text = await fs.readFile(lrc, 'utf8');
      if (text.trim()) return { text, source: 'lrc' };
    } catch { /* no .lrc file */ }
    try {
      const text = await readFileLyrics(rec.path!);
      return text ? { text, source: 'file' } : null;
    } catch { return null; }
  }

  /**
   * Write title/artist/album into the song's file and re-read it into the library.
   * The tags the file had before its first edit are kept so resetTags() can restore them.
   */
  async editTags(sourceId: string, tags: TagFields): Promise<void> {
    const rec = this.record(sourceId);
    const id = `${this.id}:${sourceId}`;
    const file = await this.writableFile(rec.path!);
    if (!this.repo.getTagOriginal(id)) this.repo.saveTagOriginal(id, await readFileTags(file));
    await this.writeAndReindex(file, tags);
  }

  /** Write the pre-edit tags back into the file. No-op for a song that was never edited. */
  async resetTags(sourceId: string): Promise<boolean> {
    const rec = this.record(sourceId);
    const id = `${this.id}:${sourceId}`;
    const original = this.repo.getTagOriginal(id);
    if (!original) return false;
    const file = await this.writableFile(rec.path!);
    await this.writeAndReindex(file, original, true);
    this.repo.clearTagOriginal(id);
    return true;
  }

  private async writableFile(file: string): Promise<string> {
    try { await fs.access(file, fs.constants.W_OK); } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') throw new ProviderError('file no longer exists; rescan the library', 404);
      throw new ProviderError('the music file is read-only', 403);
    }
    return file;
  }

  private async writeAndReindex(file: string, tags: TagFields, allowEmptyTitle = false): Promise<void> {
    if (!tags.title && !allowEmptyTitle) throw new ProviderError('title cannot be empty', 400);
    try {
      await writeFileTags(file, tags);
    } catch (e) {
      throw new ProviderError(`could not write tags: ${(e as Error).message}`, 422);
    }
    this.repo.replaceRecord(await readTrackRecord(this.root, file, this.id, this.repo, new Map()));
  }

  async getArtwork(sourceId: string): Promise<Artwork | null> {
    const rec = this.record(sourceId);
    return rec.artwork_hash ? this.repo.getArtwork(rec.artwork_hash) : null;
  }
}

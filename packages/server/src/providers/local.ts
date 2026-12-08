import fs from 'node:fs/promises';
import path from 'node:path';
import type { LibraryRepository } from '../library/repository';
import { scanLibrary, type ScanProgress } from '../library/scanner';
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

  async getArtwork(sourceId: string): Promise<Artwork | null> {
    const rec = this.record(sourceId);
    return rec.artwork_hash ? this.repo.getArtwork(rec.artwork_hash) : null;
  }
}

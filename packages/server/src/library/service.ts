import type { LibraryRepository } from './repository';
import type { ProviderRegistry } from '../providers/registry';
import type { RefreshResult } from '../providers/types';
import type { ScanProgress } from './scanner';
import { LocalFileProvider } from '../providers/local';

export interface RefreshStatus {
  running: boolean;
  providerId: string | null;
  progress: ScanProgress | null;
  lastResults: Record<string, RefreshResult>;
}

/** Serializes catalog refreshes (one at a time per provider) and exposes progress. */
export class LibraryService {
  private inflight = new Map<string, Promise<RefreshResult>>();
  readonly status: RefreshStatus = { running: false, providerId: null, progress: null, lastResults: {} };
  /** Called whenever the last running refresh finishes. */
  onIdle?: () => void;

  constructor(private repo: LibraryRepository, private providers: ProviderRegistry) {
    for (const p of providers.all()) {
      if (p instanceof LocalFileProvider) p.onProgress = (prog) => { this.status.progress = prog; };
    }
  }

  refresh(providerId: string): Promise<RefreshResult> {
    const existing = this.inflight.get(providerId);
    if (existing) return existing;
    const p = this.providers.get(providerId);
    if (!p) return Promise.reject(Object.assign(new Error(`unknown provider ${providerId}`), { statusCode: 404 }));
    const run = (async () => {
      this.status.running = true;
      this.status.providerId = providerId;
      try {
        const r = await p.refresh(this.repo);
        this.status.lastResults[providerId] = r;
        return r;
      } catch (e) {
        const r: RefreshResult = { providerId, added: 0, updated: 0, removed: 0, total: 0, errors: [(e as Error).message], durationMs: 0 };
        this.status.lastResults[providerId] = r;
        return r;
      } finally {
        this.inflight.delete(providerId);
        this.status.running = this.inflight.size > 0;
        this.status.providerId = this.status.running ? [...this.inflight.keys()][0] : null;
        if (!this.status.running) { this.status.progress = null; this.onIdle?.(); }
      }
    })();
    this.inflight.set(providerId, run);
    return run;
  }

  async refreshAll(): Promise<RefreshResult[]> {
    return Promise.all(this.providers.all().map((p) => this.refresh(p.id)));
  }
}

import { randomUUID } from 'node:crypto';
import { smartSummary, SmartStore, type SmartDetail, type SmartPlaylist, type SmartSummary } from '@ump/core';
import type { DB } from './db';
import type { LibraryRepository } from './library/repository';
import { StatsRepository } from './stats';

/** Smart playlists (table smart_store), the server side of core SmartStore; songs come from the library + play counts. */
export class SmartRepository {
  private stats: StatsRepository;
  constructor(private db: DB, private library: LibraryRepository, private now = () => Date.now()) {
    this.stats = new StatsRepository(db);
  }

  private load(): SmartStore {
    const r = this.db.prepare('SELECT data FROM smart_store WHERE id = 1').get() as { data: string } | undefined;
    let data: unknown = null;
    try { data = r ? JSON.parse(r.data) : null; } catch { /* start again */ }
    const store = new SmartStore(data as never);
    if (store.seed(new Date(this.now()).toISOString())) this.save(store);
    return store;
  }

  private save(store: SmartStore) {
    this.db.prepare('INSERT INTO smart_store(id, data) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data').run(JSON.stringify(store));
  }

  private evaluate(defs: SmartPlaylist[]) {
    const tracks = this.library.browseTracks();
    const stats = this.stats.all();
    return defs.map((d) => smartSummary(d, tracks, (id) => stats.get(id), this.now()));
  }

  list(): { playlists: SmartSummary[] } {
    return { playlists: this.evaluate(this.load().list()).map((x) => x.summary) };
  }

  get(id: string): SmartDetail | null {
    const def = this.load().get(id);
    if (!def) return null;
    const [r] = this.evaluate([def]);
    return { playlist: def, summary: r.summary, tracks: r.tracks.map(({ addedAt: _a, ...t }) => t) };
  }

  create(input: unknown): SmartPlaylist {
    const store = this.load();
    const p = store.create(input, randomUUID(), new Date(this.now()).toISOString());
    this.save(store);
    return p;
  }

  /** Adds smart playlists from a backup (ids kept); returns how many. */
  importMany(defs: SmartPlaylist[]): number {
    const store = this.load();
    let n = 0;
    for (const d of defs) { try { store.create(d, d.id, d.createdAt || new Date(this.now()).toISOString()); n++; } catch { /* skip a broken one */ } }
    if (n) this.save(store);
    return n;
  }

  /** Every smart playlist's rules. */
  all(): SmartPlaylist[] { return this.load().list(); }

  update(id: string, input: unknown): SmartPlaylist | null {
    const store = this.load();
    if (!store.get(id)) return null;
    const p = store.update(id, input);
    this.save(store);
    return p;
  }

  delete(id: string): boolean {
    const store = this.load();
    const ok = store.delete(id);
    if (ok) this.save(store);
    return ok;
  }
}

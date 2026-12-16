/** Tiny async key-value store for JSON values. */
export interface KeyValueStore {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  /** Every stored key (for Settings › Storage and the tidy-up). */
  keys?(): Promise<string[]>;
}

export class MemoryKV implements KeyValueStore {
  readonly data = new Map<string, unknown>();
  async get<T>(k: string) { const v = this.data.get(k); return v === undefined ? undefined : (structuredClone(v) as T); }
  async set<T>(k: string, v: T) { this.data.set(k, structuredClone(v)); }
  async delete(k: string) { this.data.delete(k); }
  async keys() { return [...this.data.keys()]; }
}

/**
 * IndexedDB-backed store (persists in the Android WebView; unlike localStorage it has
 * no ~5 MB cap, which matters for a large music catalog).
 */
export class IndexedDbKV implements KeyValueStore {
  private db: Promise<IDBDatabase>;

  constructor(name = 'ump', private store = 'kv') {
    this.db = new Promise((resolve, reject) => {
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(store);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }

  private async tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
    const db = await this.db;
    return new Promise((resolve, reject) => {
      const req = fn(db.transaction(this.store, mode).objectStore(this.store));
      req.onsuccess = () => resolve(req.result as T);
      req.onerror = () => reject(req.error);
    });
  }

  get<T>(k: string) { return this.tx<T | undefined>('readonly', (s) => s.get(k)); }
  async set<T>(k: string, v: T) { await this.tx('readwrite', (s) => s.put(v, k)); }
  async delete(k: string) { await this.tx('readwrite', (s) => s.delete(k)); }
  async keys() { return (await this.tx<IDBValidKey[]>('readonly', (s) => s.getAllKeys())).map(String); }
}

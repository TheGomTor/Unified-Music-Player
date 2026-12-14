import { cleanListenHistory, LISTEN_HISTORY_MAX, type ListenRecord } from '@ump/core';
import type { KeyValueStore } from './kv';

const YEARS = 'listens.years.v1';
const yearKey = (y: number) => `listens.${y}.v1`;

/**
 * The phone's listening history, one kv entry per year so a play only rewrites this year's list.
 * Read whole for the stats page and recap; capped at LISTEN_HISTORY_MAX records.
 */
export class ListenHistory {
  private byYear = new Map<number, ListenRecord[]>();
  private loaded: Promise<void> | null = null;

  constructor(private kv: KeyValueStore) {}

  private load() {
    return this.loaded ??= (async () => {
      const years = (await this.kv.get<number[]>(YEARS)) ?? [];
      for (const y of years) this.byYear.set(y, cleanListenHistory(await this.kv.get(yearKey(y))));
    })();
  }

  async add(r: ListenRecord) {
    await this.load();
    const y = new Date(r.at).getFullYear();
    const list = this.byYear.get(y) ?? [];
    list.push(r);
    list.sort((a, b) => a.at - b.at);
    const isNew = !this.byYear.has(y);
    this.byYear.set(y, list);
    await this.kv.set(yearKey(y), list);
    if (isNew) await this.kv.set(YEARS, [...this.byYear.keys()].sort());
    await this.trim();
  }

  /** Drops the oldest records past the cap. */
  private async trim() {
    let total = [...this.byYear.values()].reduce((n, l) => n + l.length, 0);
    for (const y of [...this.byYear.keys()].sort()) {
      if (total <= LISTEN_HISTORY_MAX) break;
      const list = this.byYear.get(y)!;
      const cut = Math.min(list.length, total - LISTEN_HISTORY_MAX);
      total -= cut;
      if (cut === list.length) { this.byYear.delete(y); await this.kv.delete(yearKey(y)); await this.kv.set(YEARS, [...this.byYear.keys()].sort()); }
      else { list.splice(0, cut); await this.kv.set(yearKey(y), list); }
    }
  }

  async all(): Promise<ListenRecord[]> {
    await this.load();
    return [...this.byYear.keys()].sort().flatMap((y) => this.byYear.get(y)!);
  }
}

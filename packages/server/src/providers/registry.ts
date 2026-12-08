import type { ProviderInfo } from '@ump/core';
import type { MusicProvider } from './types';

export class ProviderRegistry {
  private providers = new Map<string, MusicProvider>();

  register(p: MusicProvider): this {
    if (this.providers.has(p.id)) throw new Error(`provider "${p.id}" already registered`);
    this.providers.set(p.id, p);
    return this;
  }

  get(id: string): MusicProvider | undefined { return this.providers.get(id); }
  all(): MusicProvider[] { return [...this.providers.values()]; }

  async info(): Promise<ProviderInfo[]> {
    return Promise.all(this.all().map(async (p) => {
      const s = await p.status().catch((e) => ({ available: false, message: String(e?.message ?? e) }));
      return { id: p.id, kind: p.kind, displayName: p.displayName, available: s.available, status: s.message };
    }));
  }
}

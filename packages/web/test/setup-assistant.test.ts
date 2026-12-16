import { describe, expect, it } from 'vitest';
import { detectFirstRun, SETUP_KEY } from '../src/setup/firstRun';

function store(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    get length() { return m.size; },
    key: (i: number) => [...m.keys()][i] ?? null,
  };
}

describe('first-run setup assistant', () => {
  it('shows on a new install only', () => {
    expect(detectFirstRun(store())).toBe(true);
    expect(detectFirstRun(store({ [SETUP_KEY]: 'done' }))).toBe(false);
    expect(detectFirstRun(null)).toBe(false);
  });

  it('treats a phone with Tunebridge data as an existing user and remembers it', () => {
    const s = store({ 'ump.history.v1': '[]' });
    expect(detectFirstRun(s)).toBe(false);
    expect(s.m.get(SETUP_KEY)).toBe('existing');
    expect(detectFirstRun(store({ 'other.app': 'x' }))).toBe(true);
  });
});

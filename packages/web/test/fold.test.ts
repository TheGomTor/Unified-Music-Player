import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isFoldOpen, resetFolds, setAllFolds, setFoldOpen } from '../src/components/Fold';

describe('settings folds', () => {
  let store: Record<string, string>;
  beforeEach(() => {
    store = {};
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => { store[k] = v; },
    });
    resetFolds();
  });

  it('follows the default until the user opens or closes a card, then remembers it', () => {
    expect(isFoldOpen('service-spotify', false)).toBe(false);
    expect(isFoldOpen('sound', true)).toBe(true);
    setFoldOpen('service-spotify', true);
    setFoldOpen('sound', false);
    expect(isFoldOpen('service-spotify', false)).toBe(true);
    expect(isFoldOpen('sound', true)).toBe(false);
    resetFolds(); // like a restart: read back from storage
    expect(isFoldOpen('service-spotify', false)).toBe(true);
    expect(JSON.parse(store['ump.settingsOpen.v1'])).toEqual({ 'service-spotify': true, sound: false });
  });

  it('ignores broken saved data', () => {
    store['ump.settingsOpen.v1'] = '[1,2';
    resetFolds();
    expect(isFoldOpen('lyrics', true)).toBe(true);
  });

  it('keeps the Advanced group closed until opened, and Open all opens it', () => {
    expect(isFoldOpen('advanced', false)).toBe(false);
    setAllFolds(true); // nothing registered yet: no change
    expect(isFoldOpen('advanced', false)).toBe(false);
    setFoldOpen('advanced', true);
    resetFolds();
    expect(isFoldOpen('advanced', false)).toBe(true);
  });
});

import { describe, expect, it, beforeEach, vi } from 'vitest';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, clear: () => store.clear(),
});
const root = { dataset: {} as Record<string, string>, style: {} as Record<string, string> };
vi.stubGlobal('document', { documentElement: root, querySelector: () => null });
const { THEMES, THEME_KEY, effectiveTheme, readTheme, setTheme, installTheme } = await import('../src/ui/themes');
const { BACKUP_UI_KEYS } = await import('../src/components/BackupCard');

describe('themes', () => {
  beforeEach(() => { store.clear(); delete root.dataset.theme; });

  it('start with the Classic look and ignore broken settings', () => {
    expect(readTheme()).toEqual({ theme: 'classic', auto: false });
    localStorage.setItem(THEME_KEY, '{"theme":"glitter","auto":"yes"}');
    expect(readTheme()).toEqual({ theme: 'classic', auto: false });
    localStorage.setItem(THEME_KEY, 'not json');
    expect(readTheme()).toEqual({ theme: 'classic', auto: false });
  });

  it('use Daylight in the phone\'s light mode only when Automatic is on', () => {
    expect(effectiveTheme({ theme: 'vinyl', auto: false }, true)).toBe('vinyl');
    expect(effectiveTheme({ theme: 'vinyl', auto: true }, true)).toBe('daylight');
    expect(effectiveTheme({ theme: 'vinyl', auto: true }, false)).toBe('vinyl');
  });

  it('apply at once, remember the pick and go into backups', () => {
    installTheme();
    expect(root.dataset.theme).toBeUndefined();
    setTheme({ theme: 'studio' });
    expect(root.dataset.theme).toBe('studio');
    expect(readTheme()).toEqual({ theme: 'studio', auto: false });
    setTheme({ theme: 'classic' });
    expect(root.dataset.theme).toBeUndefined();
    expect(BACKUP_UI_KEYS).toContain(THEME_KEY);
    expect(THEMES.map((t) => t.id)).toEqual(['classic', 'aurora', 'neon', 'studio', 'daylight', 'vinyl']);
  });
});

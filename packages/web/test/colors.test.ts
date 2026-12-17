import { describe, expect, it, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, clear: () => store.clear(),
});
const { COLOR_PRESETS, LOOK_LOGO, homeIconName, logoColor, readColors, COLORS_KEY } = await import('../src/ui/colors');
const { BACKUP_UI_KEYS } = await import('../src/components/BackupCard');

describe('logo and accent colours', () => {
  beforeEach(() => localStorage.clear());

  it('defaults to matching the look and the cover colour, with the home icon untouched', () => {
    expect(readColors()).toEqual({ logo: 'look', accent: 'cover', homeIcon: false });
    localStorage.setItem(COLORS_KEY, '{"logo":"nope","accent":"blue","homeIcon":true}');
    expect(readColors()).toEqual({ logo: 'look', accent: 'blue', homeIcon: true });
    localStorage.setItem(COLORS_KEY, 'not json');
    expect(readColors().logo).toBe('look');
  });

  it('works out the logo and home-screen icon colour', () => {
    expect(logoColor({ logo: 'look' }, 'classic')).toBe('sunset'); // the original colours, so nothing changes by itself
    expect(logoColor({ logo: 'look' }, 'neon')).toBe('purple');
    expect(logoColor({ logo: 'green' }, 'neon')).toBe('green');
    expect(homeIconName({ logo: 'green', accent: 'cover', homeIcon: false }, 'classic')).toBe('sunset');
    expect(homeIconName({ logo: 'green', accent: 'cover', homeIcon: true }, 'classic')).toBe('green');
  });

  it('start-up screen, Android icons and backups know every colour', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    const logo = JSON.parse(/var LOGO = (\{.*?\});/.exec(html)![1]);
    const look = JSON.parse(/var LOOK = (\{.*?\});/.exec(html)![1]);
    expect(logo).toEqual(Object.fromEntries(COLOR_PRESETS.map((p) => [p.id, [p.from, p.to]])));
    expect(look).toEqual(LOOK_LOGO);
    const manifest = readFileSync(new URL('../android/app/src/main/AndroidManifest.xml', import.meta.url), 'utf8');
    for (const p of COLOR_PRESETS) {
      const alias = p.id === 'sunset' ? '.MainActivity' : `.Icon_${p.id}`;
      expect(manifest).toContain(`android:name="${alias}"`);
      if (p.id !== 'sunset') {
        const bg = readFileSync(new URL(`../android/app/src/main/res/drawable/ic_launcher_bg_${p.id}.xml`, import.meta.url), 'utf8');
        expect(bg).toContain(`#FF${p.from.slice(1)}`);
        expect(bg).toContain(`#FF${p.to.slice(1)}`);
      }
    }
    expect(BACKUP_UI_KEYS).toContain(COLORS_KEY);
  });
});

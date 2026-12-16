import { describe, expect, it } from 'vitest';
import { apkVersion, buildOfTag, pickUpdate, updateCheckDue, UPDATE_DOWNLOAD_PREFIX, UPDATE_CHECK_EVERY_MS } from '../src/updates';

const dl = (tag: string, name: string) => `${UPDATE_DOWNLOAD_PREFIX}${tag}/${name}`;
const rel = (run: number, extra: Record<string, unknown> = {}) => ({
  tag_name: `build-${run}`,
  body: `## 1.3.${run - 206}\n- Changes`,
  assets: [
    { name: `Tunebridge-1.3.${run - 206}.apk`, browser_download_url: dl(`build-${run}`, `Tunebridge-1.3.${run - 206}.apk`), size: 100 },
    { name: `Tunebridge-2.1.${run - 257}.apk`, browser_download_url: dl(`build-${run}`, `Tunebridge-2.1.${run - 257}.apk`), size: 200 },
  ],
  ...extra,
});

describe('in-app updates', () => {
  it('reads build numbers and APK names', () => {
    expect(buildOfTag('build-271')).toBe(271);
    expect(buildOfTag('v12')).toBe(12);
    expect(buildOfTag('latest')).toBeNull();
    expect(apkVersion('Tunebridge-2.1.14.apk')).toEqual({ major: 2, version: '2.1.14' });
    expect(apkVersion('Tunebridge-1.3.65.aab')).toBeNull();
  });

  it('offers the newest build for this edition only', () => {
    const list = [rel(273), rel(275), rel(274)];
    expect(pickUpdate(list, { edition: 1, currentBuild: 271 })).toMatchObject({ build: 275, version: '1.3.69', fileName: 'Tunebridge-1.3.69.apk', size: 100 });
    expect(pickUpdate(list, { edition: 2, currentBuild: 271 })).toMatchObject({ build: 275, version: '2.1.18', size: 200 });
    expect(pickUpdate(list, { edition: 1, currentBuild: 275 })).toBeNull();
    expect(pickUpdate(list, { edition: 1, currentBuild: 280 })).toBeNull();
  });

  it('skips drafts, pre-releases, missing editions and downloads from elsewhere', () => {
    const only2 = { ...rel(280), assets: rel(280).assets.slice(1) };
    const foreign = { ...rel(281), assets: [{ name: 'Tunebridge-1.3.75.apk', browser_download_url: 'https://evil.example/Tunebridge-1.3.75.apk' }] };
    const list = [rel(279, { draft: true }), rel(278, { prerelease: true }), only2, foreign, rel(276)];
    expect(pickUpdate(list, { edition: 1, currentBuild: 271 })?.build).toBe(276);
    expect(pickUpdate(list, { edition: 2, currentBuild: 271 })?.build).toBe(280);
    expect(pickUpdate({ message: 'API rate limit exceeded' }, { edition: 1, currentBuild: 1 })).toBeNull();
  });

  it('checks at most once a day', () => {
    const now = 1_000_000_000_000;
    expect(updateCheckDue(null, now)).toBe(true);
    expect(updateCheckDue(now - 1000, now)).toBe(false);
    expect(updateCheckDue(now - UPDATE_CHECK_EVERY_MS, now)).toBe(true);
    expect(updateCheckDue(now + 60_000, now)).toBe(true);
  });
});

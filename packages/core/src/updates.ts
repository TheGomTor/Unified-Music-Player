/**
 * In-app updates: the newest Tunebridge build published as a GitHub Release in the public releases repo
 * (CI publishes one release per main build, tag `build-<run>`, holding both editions' APKs).
 */

/** The public repo that holds only release APKs (the code repo is private). */
export const UPDATE_REPO = 'TheGomTor/Tunebridge-releases';
/** Every update download must start with this; nothing else is ever downloaded or installed. */
export const UPDATE_DOWNLOAD_PREFIX = `https://github.com/${UPDATE_REPO}/releases/download/`;
export const UPDATE_RELEASES_URL = `https://api.github.com/repos/${UPDATE_REPO}/releases?per_page=10`;
/** Automatic checks: at most this often. */
export const UPDATE_CHECK_EVERY_MS = 24 * 60 * 60 * 1000;

export interface ReleaseAsset { name: string; browser_download_url: string; size?: number }
export interface ReleaseInfo {
  tag_name: string;
  draft?: boolean;
  prerelease?: boolean;
  body?: string | null;
  html_url?: string;
  assets?: ReleaseAsset[];
}

export interface UpdateOffer {
  build: number;
  version: string;
  url: string;
  fileName: string;
  size: number;
  notes: string;
}

/** `build-271` / `v271` → 271. */
export function buildOfTag(tag: string): number | null {
  const m = /^(?:build-|v)?(\d+)$/.exec(tag.trim());
  return m ? Number(m[1]) : null;
}

/** `Tunebridge-1.3.65.apk` → {major: 1, version: '1.3.65'}. */
export function apkVersion(name: string): { major: number; version: string } | null {
  const m = /^Tunebridge-((\d+)\.\d+\.\d+)\.apk$/.exec(name);
  return m ? { major: Number(m[2]), version: m[1] } : null;
}

/**
 * The newest release newer than this build with an APK for this edition (1 = 1.x, 2 = Tunebridge 2), or null.
 * Drafts, pre-releases and downloads from anywhere but the releases repo are ignored.
 */
export function pickUpdate(releases: unknown, o: { edition: 1 | 2; currentBuild: number }): UpdateOffer | null {
  if (!Array.isArray(releases)) return null;
  let best: UpdateOffer | null = null;
  for (const r of releases as ReleaseInfo[]) {
    if (!r || typeof r.tag_name !== 'string' || r.draft || r.prerelease) continue;
    const build = buildOfTag(r.tag_name);
    if (build === null || build <= o.currentBuild || (best && build <= best.build)) continue;
    for (const a of r.assets ?? []) {
      const v = typeof a?.name === 'string' ? apkVersion(a.name) : null;
      if (!v || v.major !== o.edition) continue;
      if (typeof a.browser_download_url !== 'string' || !a.browser_download_url.startsWith(UPDATE_DOWNLOAD_PREFIX)) continue;
      best = { build, version: v.version, url: a.browser_download_url, fileName: a.name, size: Number(a.size) || 0,
        notes: typeof r.body === 'string' ? r.body.trim() : '' };
      break;
    }
  }
  return best;
}

/** Whether an automatic check is due (never checked, or the last check is a day old or from the future). */
export function updateCheckDue(lastCheck: number | null, now: number): boolean {
  return lastCheck === null || !Number.isFinite(lastCheck) || lastCheck > now || now - lastCheck >= UPDATE_CHECK_EVERY_MS;
}

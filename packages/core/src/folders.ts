import type { Track } from './track';

/**
 * Folder browsing for local songs. A folder is a path relative to the music root ("Music/Rock"), "/"-separated,
 * with no leading or trailing "/"; "" is the root. Phone songs use MediaStore's RELATIVE_PATH, server songs their
 * path under MUSIC_DIR.
 */

/** "Music\\Rock/" → "Music/Rock" (also drops empty and "." parts). */
export function cleanFolder(p: string): string {
  return p.replace(/\\/g, '/').split('/').filter((x) => x && x !== '.').join('/');
}

/**
 * Folders where phones and apps keep voice notes, voice/call recordings and meeting audio (any part of the folder path,
 * case-insensitive): WhatsApp (Business) Voice Notes, Recordings (Android 12+'s default, Samsung's Voice Recorder/Call),
 * Xiaomi's MIUI/sound_recorder (+ call_rec), Call recordings, Voice Recorder, Voice memos, Zoom, Teams, Meet, Otter.
 */
const RECORDING_PARTS = [
  /voice ?notes?$/, /^recordings?$/, /^(voice|sound|audio|call) ?recorder$/, /^sound_recorder$/, /^recorder$/,
  /^call[ _]?rec(ording)?s?$/, /^(voice|call|audio) ?recordings?$/, /^voice ?memos?$/,
  /^zoom$/, /^(microsoft )?teams$/, /^(google )?meet( recordings)?$/, /^otter$/,
];

/** Whether a folder holds voice notes or recordings rather than music (see RECORDING_PARTS). */
export function isRecordingFolder(folder: string): boolean {
  return cleanFolder(folder).toLowerCase().split('/').some((part) => RECORDING_PARTS.some((re) => re.test(part.trim())));
}

/** The folder a file is in: "Music/Rock/song.mp3" → "Music/Rock". */
export function folderOfFile(relPath: string): string {
  const parts = cleanFolder(relPath).split('/');
  parts.pop();
  return parts.join('/');
}

/** Whether a folder is one of `excluded` or inside one of them (case-insensitive, like Android's storage). */
export function inFolders(folder: string, excluded: Iterable<string>): boolean {
  const f = cleanFolder(folder).toLowerCase();
  for (const x of excluded) {
    const e = cleanFolder(x).toLowerCase();
    if (e === '' || f === e || f.startsWith(`${e}/`)) return true;
  }
  return false;
}

/** Only the outermost of the given folders ("Music" covers "Music/Rock"), sorted, without duplicates. */
export function cleanExcluded(folders: Iterable<string>): string[] {
  const list = [...new Set([...folders].map(cleanFolder))].sort((a, b) => a.localeCompare(b));
  return list.filter((f) => !list.some((o) => o !== f && inFolders(f, [o])));
}

export interface FolderFile { track: Track; folder: string }
export interface SubFolder { path: string; name: string; trackCount: number; cover: Track }
export interface FolderView {
  path: string;
  name: string;
  /** The folder above (null at the top). */
  parent: string | null;
  folders: SubFolder[];
  /** Songs directly in this folder, in album and track order. */
  tracks: Track[];
  /** Songs in this folder and every folder inside it. */
  totalTracks: number;
}

const lower = (p: string) => cleanFolder(p).toLowerCase();
const cmp = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
const order = (a: Track, b: Track) => cmp(a.album, b.album) || (a.discNo ?? 1) - (b.discNo ?? 1) || (a.trackNo ?? 0) - (b.trackNo ?? 0) || cmp(a.title, b.title);
const lastPart = (p: string) => p.slice(p.lastIndexOf('/') + 1);

/**
 * What one folder shows. Chains of folders that hold nothing but one other folder are skipped at the top, so the
 * phone opens on "Music" and "Download" rather than a lone "storage" level.
 */
export function browseFolder(files: readonly FolderFile[], folder = ''): FolderView {
  let path = cleanFolder(folder);
  const key = lower;
  const view = (p: string) => {
    const k = key(p);
    const sub = new Map<string, { path: string; tracks: Track[] }>();
    const direct: Track[] = [];
    let total = 0;
    for (const f of files) {
      const fk = key(f.folder);
      if (p && fk !== k && !fk.startsWith(`${k}/`)) continue;
      total++;
      if (fk === k) { direct.push(f.track); continue; }
      const rest = cleanFolder(f.folder).split('/').slice(p ? p.split('/').length : 0);
      const childPath = [...(p ? p.split('/') : []), rest[0]].join('/');
      const ck = key(childPath);
      const e = sub.get(ck) ?? { path: childPath, tracks: [] };
      e.tracks.push(f.track);
      sub.set(ck, e);
    }
    return { sub, direct, total };
  };
  // Use the folder's own spelling ("music/rock" → "Music/Rock").
  if (path) {
    const k = key(path);
    const hit = files.find((f) => { const fk = key(f.folder); return fk === k || fk.startsWith(`${k}/`); });
    if (hit) path = cleanFolder(hit.folder).split('/').slice(0, path.split('/').length).join('/');
  }
  let v = view(path);
  if (!path) while (v.direct.length === 0 && v.sub.size === 1) { path = [...v.sub.values()][0].path; v = view(path); }
  const folders = [...v.sub.values()].map((e) => ({
    path: e.path, name: lastPart(e.path), trackCount: e.tracks.length, cover: e.tracks.find((t) => t.hasArtwork) ?? e.tracks[0],
  })).sort((a, b) => cmp(a.name, b.name));
  return {
    path, name: path ? lastPart(path) : '', parent: path ? (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '') : null,
    folders, tracks: v.direct.slice().sort(order), totalTracks: v.total,
  };
}

/**
 * Phone folders plus cloud folders (Google Drive, OneDrive) as one tree: once a cloud has songs, each source becomes a
 * top-level folder ("On this phone", "Google Drive", …) with its own folders inside. Without cloud songs the phone's
 * folders stay at the top, as before.
 */
export const PHONE_ROOT = 'On this phone';
export function withSourceRoots(phone: readonly FolderFile[], clouds: readonly { name: string; files: readonly FolderFile[] }[]): FolderFile[] {
  const used = clouds.filter((c) => c.files.length);
  if (!used.length) return [...phone];
  const under = (root: string, files: readonly FolderFile[]) => files.map((f) => ({ track: f.track, folder: cleanFolder(`${root}/${f.folder}`) }));
  return [...under(PHONE_ROOT, phone), ...used.flatMap((c) => under(c.name, c.files))];
}

/** The songs of a folder and every folder inside it (Play / Shuffle a folder), in folder then album order. */
export function folderTracks(files: readonly FolderFile[], folder: string): Track[] {
  const k = lower(cleanFolder(folder));
  return files.filter((f) => { const fk = lower(f.folder); return !k || fk === k || fk.startsWith(`${k}/`); })
    .sort((a, b) => cmp(a.folder, b.folder) || order(a.track, b.track)).map((f) => f.track);
}

export interface MusicFolder { path: string; trackCount: number; excluded: boolean }

/** Every folder that holds songs (directly), with whether it's switched off, for Settings › Music folders. */
export function listMusicFolders(files: readonly FolderFile[], excluded: readonly string[]): MusicFolder[] {
  const counts = new Map<string, { path: string; n: number }>();
  for (const f of files) {
    const k = lower(f.folder);
    const e = counts.get(k) ?? { path: cleanFolder(f.folder), n: 0 };
    e.n++;
    counts.set(k, e);
  }
  return [...counts.values()].sort((a, b) => cmp(a.path, b.path)).map((e) => ({ path: e.path, trackCount: e.n, excluded: inFolders(e.path, excluded) }));
}

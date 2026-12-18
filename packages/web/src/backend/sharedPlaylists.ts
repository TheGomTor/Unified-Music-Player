import {
  diffShared, isPortableSong, memberFile, mergeShared, parseMemberFile, sharedFolderIdFrom, sharedFolderLink, sharedSongOf,
  SharedDriveClient, SharedDriveError, SHARED_FILE_PREFIX, trackOfSharedSong,
  type SharedChange, type SharedMember, type SharedMemberFile, type SharedOp, type SharedSong, type Track,
} from '@ump/core';
import type { KeyValueStore } from './kv';
import type { GoogleNative } from './native';

const K = 'shared.playlists.v1';
/** How often open shared playlists are checked while the app is on screen. */
export const SHARED_SYNC_MS = 2 * 60 * 1000;
/** A local edit is saved to Drive this long after the last change. */
const SAVE_DELAY_MS = 1500;

interface ViewEntry { uid: string; trackId: string; song: SharedSong }
interface Other { modified: string | null; file: SharedMemberFile }
interface State {
  folderId: string;
  playlistId: number;
  /** The folder's name, used until someone renames the playlist. */
  folderName: string;
  me: SharedMember;
  fileId: string | null;
  ops: SharedOp[];
  seq: number;
  /** The merged list as last shown, place by place. */
  view: ViewEntry[];
  others: Record<string, Other>;
  members: SharedMember[];
  dirty: boolean;
  syncedAt: number | null;
  error: string | null;
}

/** What the phone backend lets shared playlists do with its playlists and library. */
export interface SharedHost {
  /** The library and playlists have loaded. */
  ready(): Promise<void>;
  rawEntries(playlistId: number): { trackId: string; title: string | null; artist: string | null }[] | null;
  replaceAll(playlistId: number, entries: { trackId: string; title: string | null; artist: string | null }[], name: string): boolean;
  createPlaylist(name: string): number;
  markShared(playlistId: number, folderId: string): void;
  sharedPlaylists(): { id: number; name: string; remoteId: string }[];
  /** A song in the library that shows (not removed, not hidden). */
  lookup(trackId: string): Track | null;
  isRemoved(trackId: string): boolean;
  /** The same song in this library, by title and artist. */
  findSame(song: SharedSong): string | null;
  saveSongs(tracks: Track[]): Promise<void>;
  /** Playlists changed: save and tell the screens. */
  changed(): Promise<void>;
}

export interface SharedPlaylistInfo {
  folderId: string;
  link: string;
  members: { name: string; me: boolean }[];
  syncedAt: number | null;
  error: string | null;
  syncing: boolean;
  /** Changes made here that aren't in Drive yet. */
  pending: boolean;
}

export interface SharedDeps {
  kv: KeyValueStore;
  google: GoogleNative | null;
  host: SharedHost;
  fetch?: typeof fetch;
  baseUrl?: string;
  now?: () => number;
  log?: (msg: string) => void;
}

const randomId = () => {
  const b = new Uint8Array(9);
  globalThis.crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(36).padStart(2, '0')).join('').slice(0, 14);
};

/**
 * Shared playlists (both editions, Android): a playlist several Tunebridge users edit together, kept in a Google Drive
 * folder anyone with its link can edit. Each phone writes only its own member file (its changes); every phone merges all
 * of them (core `mergeShared`). Needs full Drive access (scope `drive`), asked for only when sharing or joining.
 */
export class SharedPlaylists {
  private states: Record<string, State> = {};
  private loaded: Promise<void>;
  private client: SharedDriveClient;
  private running = new Map<string, Promise<void>>();
  private saveTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<() => void>();

  constructor(private deps: SharedDeps) {
    this.client = new SharedDriveClient({ token: () => this.token(false), baseUrl: deps.baseUrl }, deps.fetch);
    this.loaded = this.load();
  }

  get available() { return Boolean(this.deps.google); }
  private now() { return (this.deps.now ?? Date.now)(); }

  private async load() {
    const v = await this.deps.kv.get<Record<string, State>>(K).catch(() => null);
    this.states = v && typeof v === 'object' ? v : {};
  }
  private async save() { await this.deps.kv.set(K, this.states); this.notify(); }
  subscribe(cb: () => void) { this.listeners.add(cb); return () => { this.listeners.delete(cb); }; }
  private notify() { for (const cb of this.listeners) { try { cb(); } catch { /* listener error */ } } }

  private async token(interactive: boolean): Promise<string> {
    if (!this.deps.google) throw new Error('Shared playlists work in the Android app');
    try {
      return (await this.deps.google.authorize({ interactive, scope: 'driveFull' })).token;
    } catch (e) {
      const m = (e as Error).message || String(e);
      if (!interactive) throw new SharedDriveError('Sign in to Google to sync shared playlists: open the playlist and tap Sign in', 401);
      throw new Error(m);
    }
  }

  /** Starts checking in the background (the app calls this once): now, every 2 min while on screen, and on coming back. */
  start() {
    void Promise.all([this.loaded, this.deps.host.ready()]).then(() => this.adopt()).then(() => this.syncAll());
    if (typeof document !== 'undefined') {
      const back = () => { if (document.visibilityState === 'visible') void this.syncAll(); };
      document.addEventListener('visibilitychange', back);
      document.addEventListener('umpvisible', back);
    }
    this.timer ??= setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') void this.syncAll();
    }, SHARED_SYNC_MS);
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }

  /** Shared playlists that came back from a backup (marked shared, nothing known here yet) are joined again. */
  private async adopt() {
    const known = new Set(Object.values(this.states).map((s) => s.playlistId));
    let added = false;
    for (const p of this.deps.host.sharedPlaylists()) {
      if (known.has(p.id) || this.states[p.remoteId]) continue;
      this.states[p.remoteId] = this.fresh(p.remoteId, p.id, p.name, { id: randomId(), name: 'Someone' });
      added = true;
    }
    if (added) await this.save();
  }

  private fresh(folderId: string, playlistId: number, folderName: string, me: SharedMember): State {
    return { folderId, playlistId, folderName, me, fileId: null, ops: [], seq: 0, view: [], others: {}, members: [me], dirty: true, syncedAt: null, error: null };
  }

  private byPlaylist(playlistId: number) { return Object.values(this.states).find((s) => s.playlistId === playlistId) ?? null; }

  async info(playlistId: number): Promise<SharedPlaylistInfo | null> {
    await this.loaded;
    const s = this.byPlaylist(playlistId);
    if (!s) return null;
    const names = new Map<string, SharedMember>();
    for (const m of s.members) names.set(m.id, m);
    names.set(s.me.id, s.me);
    return {
      folderId: s.folderId, link: sharedFolderLink(s.folderId),
      members: [...names.values()].map((m) => ({ name: m.name, me: m.id === s.me.id })).sort((a, b) => Number(b.me) - Number(a.me)),
      syncedAt: s.syncedAt, error: s.error, syncing: this.running.has(s.folderId), pending: s.dirty,
    };
  }

  /** Makes a playlist shared: a new Drive folder anyone with the link can edit, holding this phone's changes. Returns the link. */
  async share(playlistId: number, name: string): Promise<string> {
    await this.loaded;
    const already = this.byPlaylist(playlistId);
    if (already) return sharedFolderLink(already.folderId);
    await this.token(true);
    const me: SharedMember = { id: randomId(), name: await this.client.me() };
    const folderId = await this.client.createSharedFolder(`${name} (Tunebridge shared playlist)`);
    const s = this.fresh(folderId, playlistId, name, me);
    // Everything already in the playlist becomes this phone's first changes.
    const entries = this.deps.host.rawEntries(playlistId) ?? [];
    this.push(s, [{ op: 'name', name }]);
    let after: string | null = null;
    for (const e of entries) {
      const song = this.songOf(s, e);
      if (!song) continue;
      const uid = this.newUid(s);
      this.push(s, [{ op: 'add', uid, after, song }]);
      after = uid;
    }
    this.states[folderId] = s;
    this.deps.host.markShared(playlistId, folderId);
    await this.save();
    await this.syncOne(folderId);
    this.deps.log?.(`Shared "${name}" (${entries.length} songs)`);
    return sharedFolderLink(folderId);
  }

  /** Joins a shared playlist from its link; returns the playlist's id here. */
  async join(text: string): Promise<number> {
    await this.loaded;
    const folderId = sharedFolderIdFrom(text);
    if (!folderId) throw new Error('That isn\'t a shared playlist link. Paste the whole link you were sent.');
    const known = this.states[folderId];
    if (known) { await this.syncOne(folderId); return known.playlistId; }
    await this.token(true);
    const folder = await this.client.folder(folderId);
    const me: SharedMember = { id: randomId(), name: await this.client.me() };
    const name = folder.name.replace(/\s*\(Tunebridge shared playlist\)\s*$/, '') || 'Shared playlist';
    const playlistId = this.deps.host.createPlaylist(name);
    this.deps.host.markShared(playlistId, folderId);
    this.states[folderId] = this.fresh(folderId, playlistId, name, me);
    await this.save();
    await this.syncOne(folderId);
    if (this.states[folderId]?.error) throw new Error(this.states[folderId].error!);
    this.deps.log?.(`Joined "${name}"`);
    return playlistId;
  }

  /** Signs in again after access ran out, then syncs. */
  async signIn(): Promise<void> {
    await this.token(true);
    await this.syncAll();
  }

  /** Stops syncing a playlist here (it was deleted). Its changes stay in the shared folder for the others. */
  async leave(playlistId: number) {
    await this.loaded;
    const s = this.byPlaylist(playlistId);
    if (!s) return;
    delete this.states[s.folderId];
    await this.save();
    this.deps.log?.(`Left "${s.folderName}"`);
  }

  isShared(playlistId: number) { return Boolean(this.byPlaylist(playlistId)); }

  /** The playlist was edited here: turn the edit into this phone's changes and save them to Drive shortly. */
  async localEdit(playlistId: number, rename?: string) {
    await this.loaded;
    const s = this.byPlaylist(playlistId);
    if (!s) return;
    const now = this.deps.host.rawEntries(playlistId) ?? [];
    const snap = new Map(now.map((e) => [e.trackId, e]));
    const changes = diffShared(s.view, now.map((e) => e.trackId), () => this.newUid(s), (id) => this.songOf(s, snap.get(id) ?? { trackId: id, title: null, artist: null }));
    if (rename) changes.push({ op: 'name', name: rename });
    if (!changes.length) return;
    this.push(s, changes);
    s.dirty = true;
    await this.apply(s);
    await this.save();
    this.scheduleSave(s.folderId);
  }

  private scheduleSave(folderId: string) {
    clearTimeout(this.saveTimers.get(folderId));
    this.saveTimers.set(folderId, setTimeout(() => { this.saveTimers.delete(folderId); void this.syncOne(folderId); }, SAVE_DELAY_MS));
  }

  private push(s: State, changes: SharedChange[]) {
    const t = Math.max(this.now(), ...s.ops.map((o) => o.t));
    for (const c of changes) s.ops.push({ ...c, t, seq: ++s.seq } as SharedOp);
  }
  private newUid(s: State) { return `${s.me.id}.${(++s.seq).toString(36)}.${randomId().slice(0, 4)}`; }

  /** A place's song: the library's, or the one already in the shared list, or built from the saved title/artist. */
  private songOf(s: State, e: { trackId: string; title: string | null; artist: string | null }): SharedSong | null {
    const known = this.deps.host.lookup(e.trackId);
    if (known) return sharedSongOf(known);
    const inView = s.view.find((v) => v.trackId === e.trackId);
    if (inView) return inView.song;
    const providerId = e.trackId.slice(0, Math.max(0, e.trackId.indexOf(':')));
    if (!providerId) return null;
    return { id: e.trackId, providerId, sourceId: e.trackId.slice(providerId.length + 1), kind: isPortableSong({ providerId }) ? 'streaming' : 'local', title: e.title ?? 'Unknown title', artist: e.artist ?? 'Unknown Artist', album: '', durationSec: null };
  }

  async syncAll() {
    await this.loaded;
    for (const id of Object.keys(this.states)) await this.syncOne(id);
  }

  /** Reads everyone's changes, saves this phone's, and brings the playlist up to date. One at a time per playlist. */
  syncOne(folderId: string): Promise<void> {
    const running = this.running.get(folderId);
    if (running) return running.then(() => (this.states[folderId]?.dirty ? this.syncOne(folderId) : undefined));
    const p = this.doSync(folderId).finally(() => { this.running.delete(folderId); this.notify(); });
    this.running.set(folderId, p);
    this.notify();
    return p;
  }

  private async doSync(folderId: string) {
    await this.deps.host.ready();
    const s = this.states[folderId];
    if (!s) return;
    try {
      if (s.me.name === 'Someone') s.me = { ...s.me, name: await this.client.me().catch(() => 'Someone') };
      const files = await this.client.memberFiles(folderId);
      const mine = `${SHARED_FILE_PREFIX}${s.me.id}.json`;
      if (!s.fileId) s.fileId = files.find((f) => f.name === mine)?.id ?? null;
      const others: Record<string, Other> = {};
      for (const f of files) {
        if (f.id === s.fileId || f.name === mine) continue;
        const had = s.others[f.id];
        if (had && f.modifiedTime && had.modified === f.modifiedTime) { others[f.id] = had; continue; }
        const file = parseMemberFile(await this.client.read(f.id).catch(() => null));
        if (file && file.member.id !== s.me.id) others[f.id] = { modified: f.modifiedTime ?? null, file };
      }
      s.others = others;
      const body = memberFile(s.me, s.ops);
      if (!s.fileId) { s.fileId = await this.client.create(folderId, mine, body); s.dirty = false; }
      else if (s.dirty) { await this.client.write(s.fileId, body); s.dirty = false; }
      await this.apply(s);
      s.syncedAt = this.now();
      s.error = null;
    } catch (e) {
      const msg = (e as Error).message || String(e);
      if (s.error !== msg) this.deps.log?.(`Couldn't sync "${s.folderName}": ${msg}`);
      s.error = msg;
    }
    if (this.states[folderId]) await this.save();
  }

  /** Merges everyone's changes and writes the result into the playlist, finding each song on this phone. */
  private async apply(s: State) {
    const merged = mergeShared([{ member: s.me, ops: s.ops }, ...Object.values(s.others).map((o) => o.file)]);
    s.members = merged.members;
    const host = this.deps.host;
    // Streaming songs anyone can play are saved here first (one batch), unless removed from this library.
    const toSave = new Map<string, Track>();
    for (const e of merged.entries) {
      if (isPortableSong(e.song) && !host.lookup(e.song.id) && !host.isRemoved(e.song.id)) toSave.set(e.song.id, trackOfSharedSong(e.song));
    }
    if (toSave.size) await host.saveSongs([...toSave.values()]).catch((err) => this.deps.log?.(`Couldn't save shared songs: ${(err as Error).message}`));
    const resolve = (song: SharedSong) => (host.lookup(song.id) ? song.id : host.findSame(song) ?? song.id);
    s.view = merged.entries.map((e) => ({ uid: e.uid, trackId: resolve(e.song), song: e.song }));
    const changed = host.replaceAll(s.playlistId, s.view.map((v) => ({ trackId: v.trackId, title: v.song.title, artist: v.song.artist })), merged.name ?? s.folderName);
    if (changed) await host.changed();
  }
}

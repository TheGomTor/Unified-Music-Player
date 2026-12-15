import { DriveClient, driveFileChanged, driveRecord, type DriveAudio, type DriveFolder, type DriveTags, type DriveTrackRecord } from '@ump/core';
import type { KeyValueStore } from './kv';
import type { DriveNative, GoogleNative } from './native';
import type { DriveSource, DriveStatus } from './types';
import { logWarn } from '../log/errorLog';

interface Settings { signedIn: boolean; folders: DriveFolder[]; account?: string }
interface Known { modifiedTime?: string; size?: string; tags: DriveTags }

/** Lists folders and walks them for audio files (DriveClient, OneDriveClient). */
export interface FolderClient {
  folders(parent: string): Promise<DriveFolder[]>;
  walk(root: DriveFolder): AsyncGenerator<DriveAudio>;
}
/** The phone side of a cloud source: tags read from the file, covers kept on the phone. */
export type FolderNative = Pick<DriveNative, 'readTags' | 'keepCovers' | 'signOut'>;

export interface CloudFolderDeps {
  kv: KeyValueStore;
  native: FolderNative | null;
  fetch?: typeof fetch;
  baseUrl?: string;
  /** Called after signing out, so the library drops the source's songs. */
  onSignOut?: () => Promise<void>;
}

/**
 * Cloud folders the user picked (Google Drive, OneDrive): their audio files join the library and stream from the cloud.
 * Only "signed in", the account name and the folders are stored; tokens stay with Play services / the phone's keystore.
 * Tags are read once per file on the phone and remembered until the file changes.
 */
export abstract class CloudFolderService implements DriveSource {
  protected settings: Settings = { signedIn: false, folders: [] };
  private index: Record<string, Known> = {};
  protected loaded: Promise<void>;
  private subs = new Set<() => void>();
  protected abstract readonly client: FolderClient;
  private lastError: string | null = null;

  constructor(protected deps: CloudFolderDeps, private keys: { settings: string; index: string; log: string; providerId: string; signedOut: string }) {
    this.loaded = (async () => {
      const [st, idx] = await Promise.all([deps.kv.get<Settings>(keys.settings), deps.kv.get<Record<string, Known>>(keys.index)]);
      this.settings = { signedIn: false, folders: [], ...(st ?? {}) };
      this.index = idx ?? {};
    })();
  }

  abstract get available(): boolean;
  /** A current access token; interactive = show the sign-in screens. */
  protected abstract authToken(interactive: boolean): Promise<string>;
  /** Forget the sign-in on the phone (and covers kept there). */
  protected async nativeSignOut(): Promise<void> { await this.deps.native?.signOut(); }
  /** The account to show after signing in, if the service has one. */
  protected async accountName(): Promise<string | undefined> { return undefined; }

  subscribe(cb: () => void) { this.subs.add(cb); return () => { this.subs.delete(cb); }; }
  protected emit() { for (const cb of this.subs) cb(); }
  protected save() { return this.deps.kv.set(this.keys.settings, this.settings); }

  protected async token(interactive: boolean): Promise<string> {
    try {
      return await this.authToken(interactive);
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (!interactive && code === 'NEEDS_SIGN_IN') {
        this.settings = { ...this.settings, signedIn: false };
        await this.save();
        this.emit();
      }
      throw e;
    }
  }

  async status(): Promise<DriveStatus> {
    await this.loaded;
    const songs = Object.keys(this.index).length;
    return { available: this.available, signedIn: this.settings.signedIn, account: this.settings.account, folders: this.settings.folders.map((f) => ({ ...f })), songs, error: this.lastError };
  }

  /** Whether the library should be synced from Drive (signed in with at least one folder). */
  async active(): Promise<boolean> { await this.loaded; return this.settings.signedIn && this.settings.folders.length > 0; }

  async signIn(): Promise<void> {
    await this.loaded;
    await this.token(true);
    const account = await this.accountName().catch(() => undefined);
    this.settings = { ...this.settings, signedIn: true, ...(account ? { account } : {}) };
    this.lastError = null;
    await this.save();
    this.emit();
  }

  async signOut(): Promise<void> {
    await this.loaded;
    this.settings = { signedIn: false, folders: [] };
    this.index = {};
    await Promise.all([this.save(), this.deps.kv.set(this.keys.index, this.index), this.nativeSignOut().catch(() => {})]);
    await this.deps.onSignOut?.();
    this.emit();
  }

  async browse(parent: string): Promise<DriveFolder[]> {
    await this.loaded;
    return this.client.folders(parent);
  }

  async addFolder(f: DriveFolder): Promise<void> {
    await this.loaded;
    if (this.settings.folders.some((x) => x.id === f.id)) return;
    this.settings = { ...this.settings, folders: [...this.settings.folders, { id: f.id, name: f.name }] };
    await this.save();
    this.emit();
  }

  async removeFolder(id: string): Promise<void> {
    await this.loaded;
    this.settings = { ...this.settings, folders: this.settings.folders.filter((x) => x.id !== id) };
    await this.save();
    this.emit();
  }

  /** Every song in the picked folders; tags are read only for new or changed files (3 at a time). */
  async scan(progress?: (done: number, total: number) => void): Promise<DriveTrackRecord[]> {
    await this.loaded;
    if (!this.settings.signedIn) throw new Error(this.keys.signedOut);
    const files = new Map<string, DriveAudio>();
    try {
      for (const folder of this.settings.folders) for await (const f of this.client.walk(folder)) if (!files.has(f.id)) files.set(f.id, f);
    } catch (e) {
      this.lastError = (e as Error).message;
      this.emit();
      throw e;
    }
    const all = [...files.values()];
    const todo = all.filter((f) => driveFileChanged(f, this.index[f.id]));
    const next: Record<string, Known> = {};
    for (const f of all) if (!todo.includes(f) && this.index[f.id]) next[f.id] = this.index[f.id];
    let done = 0, failed = 0;
    const work = [...todo];
    const readOne = async () => {
      for (let f = work.shift(); f; f = work.shift()) {
        try {
          const tags = this.deps.native ? await this.deps.native.readTags({ fileId: f.id }) : {};
          next[f.id] = { modifiedTime: f.modifiedTime, size: f.size, tags };
        } catch (e) {
          failed++;
          if (failed <= 3) logWarn(this.keys.log, `Couldn't read the tags of ${f.name}: ${(e as Error).message}`);
        }
        progress?.(++done, todo.length);
      }
    };
    await Promise.all([readOne(), readOne(), readOne()]);
    this.index = next;
    this.lastError = failed ? `Couldn't read ${failed} file${failed === 1 ? '' : 's'}; they show by file name and are tried again next time` : null;
    await this.deps.kv.set(this.keys.index, this.index);
    await this.deps.native?.keepCovers({ ids: Object.keys(next).filter((id) => next[id].tags.hasCover) }).catch(() => {});
    this.emit();
    return all.map((f) => driveRecord(f, next[f.id]?.tags ?? null, this.keys.providerId));
  }
}

export interface DriveDeps extends CloudFolderDeps { google: GoogleNative | null; native: DriveNative | null }

/** Google Drive: Google Play services keeps the sign-in (scope drive.readonly). */
export class GoogleDriveService extends CloudFolderService {
  protected readonly client: DriveClient;
  constructor(private gdeps: DriveDeps) {
    super(gdeps, { settings: 'settings.gdrive.v1', index: 'gdrive.index.v1', log: 'drive', providerId: 'gdrive', signedOut: 'Google Drive signed out — sign in again in Settings' });
    this.client = new DriveClient({ token: () => this.token(false), baseUrl: gdeps.baseUrl }, gdeps.fetch);
  }
  get available() { return Boolean(this.gdeps.google && this.gdeps.native); }
  protected async authToken(interactive: boolean): Promise<string> {
    if (!this.gdeps.google) throw new Error('Google Drive works in the Android app');
    return (await this.gdeps.google.authorize({ interactive, scope: 'drive' })).token;
  }
}

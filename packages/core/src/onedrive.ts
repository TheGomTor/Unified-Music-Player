import { isDriveAudio, type DriveAudio, type DriveFolder } from './drive';

/**
 * OneDrive folders as a music source (read-only), through Microsoft Graph. Environment-agnostic: `fetch` and the token
 * are injected. Only file lists come from here; the phone streams files and reads their tags itself (OneDrivePlugin).
 *
 * Ids are "<drive id>~<item id>", so files in folders shared from another person's OneDrive work the same way
 * (Graph addresses them as /drives/<drive id>/items/<item id>).
 */
export const GRAPH_API = 'https://graph.microsoft.com/v1.0';
/** Read-only access to the user's files and files shared with them; offline_access gives the refresh token. */
export const ONEDRIVE_SCOPES = 'Files.Read.All offline_access';
export const ONEDRIVE_REDIRECT_URI = 'unifiedplayer://onedrive-callback';

export class OneDriveError extends Error {
  constructor(message: string, readonly statusCode = 502) { super(message); }
}

/** A Graph driveItem (only the fields we ask for). */
export interface GraphItem {
  id: string; name: string; size?: number; lastModifiedDateTime?: string;
  file?: { mimeType?: string }; folder?: { childCount?: number };
  parentReference?: { driveId?: string };
  /** A shortcut or shared item that lives in another drive. */
  remoteItem?: { id: string; name?: string; folder?: unknown; file?: { mimeType?: string }; parentReference?: { driveId?: string } };
}

export const oneDriveId = (driveId: string, itemId: string) => `${driveId}~${itemId}`;
export function splitOneDriveId(id: string): { driveId: string; itemId: string } | null {
  const m = /^([A-Za-z0-9!_.-]+)~([A-Za-z0-9!_.-]+)$/.exec(id);
  return m ? { driveId: m[1], itemId: m[2] } : null;
}

/** The folder an item stands for (itself, or the remote folder a shortcut/share points to), else null. */
export function graphFolder(it: GraphItem): DriveFolder | null {
  if (it.remoteItem?.folder && it.remoteItem.parentReference?.driveId) {
    return { id: oneDriveId(it.remoteItem.parentReference.driveId, it.remoteItem.id), name: it.remoteItem.name ?? it.name };
  }
  if (it.folder && it.parentReference?.driveId) return { id: oneDriveId(it.parentReference.driveId, it.id), name: it.name };
  return null;
}

export interface OneDriveClientConfig { token: () => Promise<string>; baseUrl?: string; pageSize?: number; maxFiles?: number }

export class OneDriveClient {
  private fetchImpl: typeof fetch;
  constructor(readonly cfg: OneDriveClientConfig, fetchImpl?: typeof fetch) {
    this.fetchImpl = fetchImpl ?? ((...a) => globalThis.fetch(...a));
  }

  private get base() { return this.cfg.baseUrl ?? GRAPH_API; }

  private async get<T = any>(url: string): Promise<T> {
    let res: Response;
    try { res = await this.fetchImpl(url, { headers: { Authorization: `Bearer ${await this.cfg.token()}`, Accept: 'application/json' } }); } catch (e) {
      if (e instanceof OneDriveError) throw e;
      if ((e as { code?: string }).code === 'NEEDS_SIGN_IN') throw e;
      throw new OneDriveError(`Can't reach OneDrive: ${(e as Error).message}`, 503);
    }
    if (res.status === 401) throw new OneDriveError('OneDrive sign-in expired — sign in again in Settings', 401);
    if (res.status === 403) {
      let reason = '';
      try { reason = (await res.json())?.error?.message ?? ''; } catch { /* no body */ }
      throw new OneDriveError(`OneDrive refused: ${reason || 'no access'}`, 403);
    }
    if (res.status === 404) throw new OneDriveError('That OneDrive folder no longer exists or isn\'t shared with you', 404);
    if (!res.ok) throw new OneDriveError(`OneDrive answered HTTP ${res.status}`);
    return res.json() as Promise<T>;
  }

  /** Every item of a Graph collection, following @odata.nextLink. */
  private async all(path: string): Promise<GraphItem[]> {
    const out: GraphItem[] = [];
    const sel = 'id,name,size,lastModifiedDateTime,file,folder,parentReference,remoteItem';
    let next: string | undefined = `${this.base}${path}${path.includes('?') ? '&' : '?'}$select=${sel}&$top=${this.cfg.pageSize ?? 200}`;
    while (next) {
      const r: { value?: GraphItem[]; '@odata.nextLink'?: string } = await this.get(next);
      out.push(...(r.value ?? []));
      next = r['@odata.nextLink'];
    }
    return out;
  }

  /** The signed-in person's name (the owner of their OneDrive). */
  async account(): Promise<string | undefined> {
    const r: { owner?: { user?: { displayName?: string } } } = await this.get(`${this.base}/me/drive?$select=owner`);
    return r.owner?.user?.displayName || undefined;
  }

  /** Items directly in a folder ("root" = My files). */
  children(folderId: string): Promise<GraphItem[]> {
    if (folderId === 'root') return this.all('/me/drive/root/children');
    const p = splitOneDriveId(folderId);
    if (!p) throw new OneDriveError('Not a OneDrive folder', 404);
    return this.all(`/drives/${encodeURIComponent(p.driveId)}/items/${encodeURIComponent(p.itemId)}/children`);
  }

  /** Folders to pick from ("root" = My files; "shared" = Shared with me). */
  async folders(parent: string): Promise<DriveFolder[]> {
    const items = parent === 'shared' ? await this.all('/me/drive/sharedWithMe') : await this.children(parent);
    return items.map(graphFolder).filter((f): f is DriveFolder => f !== null).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Every audio file in a folder and the folders inside it (each folder once, at most maxFiles files). */
  async *walk(root: DriveFolder): AsyncGenerator<DriveAudio> {
    const seen = new Set<string>([root.id]);
    const queue: { id: string; path: string }[] = [{ id: root.id, path: root.name }];
    let n = 0;
    const max = this.cfg.maxFiles ?? 50000;
    while (queue.length) {
      const { id, path } = queue.shift()!;
      for (const it of await this.children(id)) {
        const folder = graphFolder(it);
        if (folder) {
          if (!seen.has(folder.id)) { seen.add(folder.id); queue.push({ id: folder.id, path: `${path}/${folder.name}` }); }
          continue;
        }
        const file = it.remoteItem?.file ? it.remoteItem : it.file ? it : null;
        const driveId = it.remoteItem?.file ? it.remoteItem.parentReference?.driveId : it.parentReference?.driveId;
        if (!file || !driveId) continue;
        const mimeType = (it.remoteItem?.file ?? it.file)?.mimeType ?? '';
        if (!isDriveAudio({ name: it.name, mimeType })) continue;
        yield {
          id: oneDriveId(driveId, file.id), name: it.name, mimeType, folder: path,
          modifiedTime: it.lastModifiedDateTime, size: it.size === undefined ? undefined : String(it.size),
        };
        if (++n >= max) return;
      }
    }
  }
}

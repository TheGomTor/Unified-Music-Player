import { OneDriveClient } from '@ump/core';
import { CloudFolderService, type CloudFolderDeps } from './drive';
import type { OneDriveNative } from './native';

export interface OneDriveDeps extends CloudFolderDeps {
  native: OneDriveNative | null;
  /** Tests: a fixed token instead of the phone's sign-in. */
  testToken?: () => Promise<string>;
}

/** How long to wait for Microsoft's sign-in page to come back to the app. */
const SIGN_IN_WAIT_MS = 10 * 60 * 1000;

/**
 * OneDrive folders (personal and work/school accounts), read-only through Microsoft Graph. The sign-in and its tokens
 * live on the phone (OneDrivePlugin); the page only asks it for a current access token to list folders.
 */
export class OneDriveService extends CloudFolderService {
  protected readonly client: OneDriveClient;
  private configured = false;

  constructor(private odeps: OneDriveDeps) {
    super(odeps, { settings: 'settings.onedrive.v1', index: 'onedrive.index.v1', log: 'onedrive', providerId: 'onedrive', signedOut: 'OneDrive signed out — sign in again in Settings' });
    this.client = new OneDriveClient({ token: () => this.token(false), baseUrl: odeps.baseUrl }, odeps.fetch);
    const ready = this.loaded;
    this.loaded = (async () => {
      await ready;
      this.configured = Boolean(odeps.testToken) || Boolean(await odeps.native?.info().then((i) => i.configured, () => false));
    })();
  }

  get available() { return this.configured; }

  protected async authToken(interactive: boolean): Promise<string> {
    if (this.odeps.testToken) return this.odeps.testToken();
    const native = this.odeps.native;
    if (!native) throw new Error('OneDrive works in the Android app');
    if (interactive) {
      if (!this.configured) throw new Error('This build of Tunebridge has no Microsoft app registration yet — see the OneDrive guide');
      await new Promise<void>((resolve, reject) => {
        let done = false;
        const timer = setTimeout(() => finish({ ok: false, error: 'Sign-in timed out — try again' }), SIGN_IN_WAIT_MS);
        const handle = native.addListener('signInResult', (r) => finish(r));
        function finish(r: { ok: boolean; error?: string }) {
          if (done) return;
          done = true;
          clearTimeout(timer);
          void handle.then((h) => h.remove());
          if (r.ok) resolve(); else reject(new Error(r.error || 'Sign-in was cancelled'));
        }
        native.signIn().catch((e) => finish({ ok: false, error: (e as Error).message }));
      });
    }
    return (await native.token()).token;
  }

  protected accountName() { return this.client.account(); }
}

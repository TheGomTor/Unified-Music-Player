import { Capacitor, registerPlugin, type PermissionState } from '@capacitor/core';
import { SecureStoragePlugin } from 'capacitor-secure-storage-plugin';
import type { SongTags } from '@ump/core';
import type { MediaLibrary, NativeAudioTrack, PermissionResult, SecretStore } from './device';

/**
 * JS side of the app's own native plugin (android/app/src/main/java/.../MediaLibraryPlugin.java),
 * which reads Android's MediaStore audio index.
 */
interface MediaLibraryPlugin {
  checkPermissions(): Promise<{ audio: PermissionState }>;
  requestPermissions(): Promise<{ audio: PermissionState }>;
  listTracks(): Promise<{ tracks: NativeAudioTrack[] }>;
  writeTags(o: { id: string; title: string; artist: string; album: string }): Promise<{ original: SongTags; track?: NativeAudioTrack }>;
}

const MediaLibraryNative = registerPlugin<MediaLibraryPlugin>('MediaLibrary');

const toResult = (s: PermissionState): PermissionResult => (s === 'granted' ? 'granted' : s === 'denied' ? 'denied' : 'prompt');

export const nativeMediaLibrary: MediaLibrary = {
  async permission(request) {
    const cur = await MediaLibraryNative.checkPermissions();
    if (cur.audio === 'granted' || !request) return toResult(cur.audio);
    return toResult((await MediaLibraryNative.requestPermissions()).audio);
  },
  async list() {
    return (await MediaLibraryNative.listTracks()).tracks;
  },
  async writeTags(id, tags) {
    return MediaLibraryNative.writeTags({ id, ...tags });
  },
};

/** Android Keystore-backed secret storage (the Subsonic password lives here, not in IndexedDB). */
export const nativeSecrets: SecretStore = {
  async get(key) {
    try { return (await SecureStoragePlugin.get({ key })).value; } catch { return null; } // throws when missing
  },
  async set(key, value) { await SecureStoragePlugin.set({ key, value }); },
  async remove(key) { try { await SecureStoragePlugin.remove({ key }); } catch { /* not present */ } },
};

export const isNativeApp = () => Capacitor.isNativePlatform();

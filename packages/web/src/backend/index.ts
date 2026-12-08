import type { Backend } from './types';
import { HttpBackend } from './http';
import { DeviceBackend } from './device';
import { IndexedDbKV } from './kv';
import { convertFileSrc, isNativeApp, nativeMediaLibrary, nativeSecrets } from './native';

export * from './types';

function createBackend(): Backend {
  // Inside the Android app there is no Node server: everything runs on the phone.
  // `?device` lets you preview the on-device backend in a desktop browser (demo stream only).
  const forceDevice = typeof location !== 'undefined' && new URLSearchParams(location.search).has('device');
  if (!isNativeApp() && !forceDevice) return new HttpBackend();
  const native = isNativeApp();
  const backend = new DeviceBackend({
    kv: new IndexedDbKV(),
    mediaLibrary: native ? nativeMediaLibrary : null,
    secrets: native ? nativeSecrets : {
      // Browser preview only: never used in the app.
      async get(k) { return sessionStorage.getItem(k); },
      async set(k, v) { sessionStorage.setItem(k, v); },
      async remove(k) { sessionStorage.removeItem(k); },
    },
    fileSrc: convertFileSrc,
    objectUrl: (data, mime) => URL.createObjectURL(new Blob([data as BlobPart], { type: mime })),
    revokeObjectUrl: (u) => URL.revokeObjectURL(u),
  });
  // Pick up new/removed songs on every launch (like the server's SCAN_ON_START).
  backend.ready.then(() => backend.refreshAll()).catch(() => {});
  return backend;
}

export const backend: Backend = createBackend();

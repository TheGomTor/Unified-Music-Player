import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'io.github.thegomtor.unifiedplayer',
  appName: 'Unified Player',
  webDir: 'dist',
  android: {
    // Many self-hosted Navidrome/Subsonic servers are plain http:// on the home network;
    // the app itself is served from https://localhost, so allow loading http media.
    allowMixedContent: true,
  },
  plugins: {
    // Route fetch() through native HTTP so Subsonic API calls aren't subject to browser CORS.
    CapacitorHttp: { enabled: true },
  },
};

export default config;

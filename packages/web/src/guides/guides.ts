// The setup guides in docs/guides, bundled so they open offline. Edit the Markdown files, not this.
import youtube from '../../../../docs/guides/youtube-setup.md?raw';
import spotify from '../../../../docs/guides/spotify-setup.md?raw';
import tidal from '../../../../docs/guides/tidal-setup.md?raw';
import lastfm from '../../../../docs/guides/scrobbling-setup.md?raw';
import auto from '../../../../docs/guides/android-auto-setup.md?raw';
import drive from '../../../../docs/guides/drive-setup.md?raw';
import onedrive from '../../../../docs/guides/onedrive-setup.md?raw';
import index from '../../../../docs/guides/README.md?raw';

export type GuideId = 'youtube' | 'spotify' | 'tidal' | 'lastfm' | 'auto' | 'drive' | 'onedrive' | 'index';
export const GUIDES: Record<GuideId, string> = { youtube, spotify, tidal, lastfm, auto, drive, onedrive, index };
export const isGuideId = (s: string): s is GuideId => s in GUIDES;
/** Links between guides use the file names; inside the app they open the guide page. */
export const GUIDE_FILES: Record<string, GuideId> = {
  'youtube-setup.md': 'youtube', 'spotify-setup.md': 'spotify', 'tidal-setup.md': 'tidal', 'scrobbling-setup.md': 'lastfm', 'android-auto-setup.md': 'auto', 'drive-setup.md': 'drive', 'onedrive-setup.md': 'onedrive', 'README.md': 'index',
};

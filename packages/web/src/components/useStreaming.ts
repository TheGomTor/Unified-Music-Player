import { useEffect, useState, useSyncExternalStore } from 'react';
import { backend } from '../backend';
import { isStreamingOn, subscribeStreamingOn, type StreamingService } from '../backend/streamingSwitch';
import { useSpotifyStatus } from '../spotify/SpotifyView';
import { useTidalStatus } from '../tidal/TidalView';

/** Whether a service's on/off switch (Settings) is on. */
export function useStreamingOn(s: StreamingService): boolean {
  return useSyncExternalStore(subscribeStreamingOn, () => isStreamingOn(s));
}

/**
 * Which streaming services are set up and switched on. Their menu tabs and Search sections only show then.
 * Both are false until known, and on the computer.
 */
export function useStreamingSetup(): { youtube: boolean; spotify: boolean; tidal: boolean } {
  const c = useStreamingConfigured();
  const yt = useStreamingOn('youtube');
  const sp = useStreamingOn('spotify');
  const td = useStreamingOn('tidal');
  return { youtube: c.youtube && yt, spotify: c.spotify && sp, tidal: c.tidal && td };
}

/** Which streaming services are set up (YouTube: an API key is saved; Spotify and TIDAL: signed in), on or off. */
export function useStreamingConfigured(): { youtube: boolean; spotify: boolean; tidal: boolean } {
  const yt = backend.youtube;
  const [youtube, setYoutube] = useState(false);
  useEffect(() => {
    if (!yt) return;
    let live = true;
    const load = () => { void yt.hasKey().then((k) => { if (live) setYoutube(k); }); };
    load();
    const off = yt.subscribe(load);
    return () => { live = false; off(); };
  }, [yt]);
  const sp = useSpotifyStatus();
  const td = useTidalStatus();
  return { youtube, spotify: Boolean(sp?.signedIn), tidal: Boolean(td?.signedIn) };
}

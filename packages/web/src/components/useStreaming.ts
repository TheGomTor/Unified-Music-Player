import { useEffect, useState } from 'react';
import { backend } from '../backend';
import { useSpotifyStatus } from '../spotify/SpotifyView';

/**
 * Which streaming services are set up (YouTube: an API key is saved; Spotify: signed in). Their menu
 * tabs and Search sections only show once they are. Both are false until known, and on the computer.
 */
export function useStreamingSetup(): { youtube: boolean; spotify: boolean } {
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
  return { youtube, spotify: Boolean(sp?.signedIn) };
}

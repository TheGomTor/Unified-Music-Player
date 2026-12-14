import { Fragment, useEffect, useState } from 'react';
import { Fold } from './Fold';
import { nativeDiagnostics } from '../backend/native';
import { YT_BACKGROUND } from '../backend/features';
import { backend, type ScrobbleStatus, type SpotifyStatus, type YouTubeAccountStatus } from '../backend';
import { useSpotifyStatus } from '../spotify/SpotifyView';
import { useStreamingConfigured, useStreamingOn } from './useStreaming';
import { useRadioStore } from '../radio/store';

export interface ServicesInput {
  spotify?: { status: SpotifyStatus | null; on: boolean } | null;
  youtube?: { keySaved: boolean; on: boolean; account: YouTubeAccountStatus | null } | null;
  /** Subsonic server address; null = not set up; undefined = set on the computer's server. */
  subsonic?: string | null;
  scrobble?: ScrobbleStatus | null;
  radio: { stations: number; podcasts: number };
}

const hostOf = (url: string) => { try { return new URL(url).host; } catch { return url; } };

/** One line per service for About › Connected services. */
export function serviceLines(i: ServicesInput): { name: string; state: string }[] {
  const out: { name: string; state: string }[] = [];
  if (i.spotify) {
    const st = i.spotify.status;
    let state = !st ? '…' : st.signedIn ? `Signed in${st.user ? ` as ${st.user}` : ''}${st.premium == null ? '' : st.premium ? ' · Premium' : ' · Free (Premium needed to play)'}` : 'Not signed in';
    if (!i.spotify.on) state += ' · switched off';
    out.push({ name: 'Spotify', state });
  }
  if (i.youtube) {
    const parts = [i.youtube.keySaved ? 'API key saved' : 'No API key'];
    if (i.youtube.account?.signedIn) parts.push(`signed in with Google${i.youtube.account.name ? ` as ${i.youtube.account.name}` : ''}`);
    if (!i.youtube.on) parts.push('switched off');
    out.push({ name: 'YouTube', state: parts.join(' · ') });
  }
  if (i.subsonic !== undefined) out.push({ name: 'Subsonic', state: i.subsonic ? `Connected to ${hostOf(i.subsonic)}` : 'Not set up' });
  if (i.scrobble) {
    out.push({ name: 'Last.fm', state: i.scrobble.lastfm.user ? `Scrobbling as ${i.scrobble.lastfm.user}` : 'Not connected' });
    out.push({ name: 'ListenBrainz', state: i.scrobble.listenbrainz.user ? `Scrobbling as ${i.scrobble.listenbrainz.user}` : 'Not connected' });
  }
  const r = i.radio;
  out.push({ name: 'Radio & Podcasts', state: r.stations || r.podcasts ? [r.stations ? `${r.stations} station${r.stations === 1 ? '' : 's'}` : '', r.podcasts ? `${r.podcasts} podcast${r.podcasts === 1 ? '' : 's'} followed` : ''].filter(Boolean).join(' · ') : 'Free, nothing followed yet' });
  return out;
}

function useServices(): ServicesInput {
  const spotify = useSpotifyStatus();
  const spotifyOn = useStreamingOn('spotify');
  const youtubeOn = useStreamingOn('youtube');
  const configured = useStreamingConfigured();
  const { radio, podcasts } = useRadioStore();
  const [account, setAccount] = useState<YouTubeAccountStatus | null>(null);
  const [subsonic, setSubsonic] = useState<string | null | undefined>(backend.settings ? null : undefined);
  const [scrobble, setScrobble] = useState<ScrobbleStatus | null>(null);
  useEffect(() => {
    let live = true;
    backend.youtubeAccount?.status().then((s) => { if (live) setAccount(s); }).catch(() => {});
    backend.settings?.getSubsonic().then((s) => { if (live) setSubsonic(s?.url ?? null); }).catch(() => {});
    const sc = backend.scrobble;
    const load = () => { sc?.status().then((s) => { if (live) setScrobble(s); }).catch(() => {}); };
    load();
    const off = sc?.subscribe(load);
    return () => { live = false; off?.(); };
  }, []);
  return {
    spotify: backend.spotify ? { status: spotify, on: spotifyOn } : null,
    youtube: backend.youtube ? { keySaved: configured.youtube, on: youtubeOn, account } : null,
    subsonic, scrobble,
    radio: { stations: radio.favourites.length, podcasts: podcasts.follows.length },
  };
}

/** "2.0.07 (build 164)" → { version, build }. */
export function splitAppVersion(app: string): { version: string; build: string | null } {
  const m = /^(.*?)\s*\(build\s+(\d+)\)\s*$/.exec(app.trim());
  return m ? { version: m[1], build: m[2] } : { version: app.trim(), build: null };
}

export function editionName(personal: boolean): string {
  return personal ? 'Tunebridge 2 · personal edition' : 'Tunebridge';
}

/** Settings › About Tunebridge: the app's version and edition, and which services are connected. */
export function AboutCard() {
  const [app, setApp] = useState<string | null>(null);
  useEffect(() => { nativeDiagnostics?.info().then((i) => setApp(i.app)).catch(() => {}); }, []);
  const v = app ? splitAppVersion(app) : null;
  const services = useServices();
  const status = v ? `Version ${v.version}` : nativeDiagnostics ? undefined : 'Computer version';
  return (
    <Fold id="about" title="About Tunebridge" status={status} defaultOpen={false}>
      <div className="about-head">
        <img src="./icon.svg" alt="" width={56} height={56} className="about-icon" />
        <div>
          <div className="strong">{editionName(YT_BACKGROUND)}</div>
          <div className="muted small">Bridging all your music</div>
        </div>
      </div>
      <dl className="about-list">
        <dt>Version</dt><dd>{v ? v.version : nativeDiagnostics ? '…' : 'Computer (web) version'}</dd>
        {v?.build && <><dt>Build</dt><dd>{v.build}</dd></>}
        <dt>Edition</dt><dd>{YT_BACKGROUND ? 'Personal (2.x): YouTube keeps playing in the background' : 'Standard (1.x)'}</dd>
      </dl>
      <h4 className="about-sub">Connected services</h4>
      <dl className="about-list">
        {serviceLines(services).map((l) => <Fragment key={l.name}><dt>{l.name}</dt><dd>{l.state}</dd></Fragment>)}
      </dl>
    </Fold>
  );
}

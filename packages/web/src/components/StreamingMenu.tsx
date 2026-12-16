import { useEffect } from 'react';
import { setFoldOpen } from './Fold';
import { backend } from '../backend';
import type { StreamingService } from '../backend/streamingSwitch';
import { Icon, type IconName } from '../ui/icons';
import { href } from '../ui/router';
import { Sheet } from '../ui/Sheet';
import { useBackLayer } from '../ui/layers';
import { useStreamingConfigured, useStreamingOn } from './useStreaming';
import { openSettingsCard, useScrollToPendingService } from '../ui/settingsCard';

/** off = switched off in Settings (red); setup = on but not set up yet (yellow); ready = set up and on (green). */
export type StreamingLight = 'off' | 'setup' | 'ready';

export type StreamingEntry = { service: StreamingService; label: string; icon: IconName; light: StreamingLight; to: string };

const INFO: Record<StreamingService, { label: string; icon: IconName; to: () => string }> = {
  youtube: { label: 'YouTube Music', icon: 'youtube', to: href.youtube },
  spotify: { label: 'Spotify', icon: 'spotify', to: href.spotify },
  tidal: { label: 'TIDAL', icon: 'tidal', to: href.tidal },
  soundcloud: { label: 'SoundCloud', icon: 'soundcloud', to: href.soundcloud },
  audius: { label: 'Audius', icon: 'audius', to: href.audius },
  mixcloud: { label: 'Mixcloud', icon: 'mixcloud', to: href.mixcloud },
};

export function lightOf(on: boolean, configured: boolean): StreamingLight {
  return !on ? 'off' : configured ? 'ready' : 'setup';
}

/** The overall light on the menu button: green if any service is ready, else yellow if any is on, else red. */
export function overallLight(lights: StreamingLight[]): StreamingLight {
  return lights.includes('ready') ? 'ready' : lights.includes('setup') ? 'setup' : 'off';
}

/** Every streaming service this app has (none on the computer), with its light. */
export function useStreamingStatus(): StreamingEntry[] {
  const c = useStreamingConfigured();
  const on = { youtube: useStreamingOn('youtube'), spotify: useStreamingOn('spotify'), tidal: useStreamingOn('tidal'), soundcloud: useStreamingOn('soundcloud'), audius: useStreamingOn('audius'), mixcloud: useStreamingOn('mixcloud') };
  const has = { youtube: Boolean(backend.youtube), spotify: Boolean(backend.spotify), tidal: Boolean(backend.tidal), soundcloud: Boolean(backend.soundcloud), audius: Boolean(backend.audius), mixcloud: Boolean(backend.mixcloud) };
  return (Object.keys(INFO) as StreamingService[]).filter((s) => has[s]).sort((a, b) => INFO[a].label.localeCompare(INFO[b].label)).map((s) => ({
    service: s, label: INFO[s].label, icon: INFO[s].icon, light: lightOf(on[s], c[s]), to: INFO[s].to(),
  }));
}

const STATUS: Record<StreamingLight, string> = { ready: 'On', setup: 'On · not set up yet', off: 'Off' };

/** Open Settings at this service's card. */
export function openServiceSettings(s: StreamingService) { openSettingsCard(`service-${s}`); }
export { useScrollToPendingService, openSettingsCard };

/** The streaming services with their lights. Green opens the service; red and yellow open its card in Settings. */
export function StreamingSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const list = useStreamingStatus();
  const dismiss = useBackLayer(open, onClose);
  const go = (e: StreamingEntry) => {
    // Leave the sheet's history entry first, then go where the row points (also when Settings is already open).
    dismiss(() => { if (e.light === 'ready') location.hash = e.to; else openSettingsCard(`service-${e.service}`); });
  };
  return (
    <Sheet open={open} onDismiss={() => dismiss()} label="Streaming services">
      <h2 className="sheet-title">Streaming services</h2>
      <div className="stream-list">
        {list.map((e) => (
          <button key={e.service} className="stream-row" onClick={() => go(e)}>
            <span className={`light ${e.light}`} aria-hidden="true" />
            <Icon name={e.icon} size={22} />
            <span className="grow"><span className="strong">{e.label}</span><span className="muted small">{STATUS[e.light]}</span></span>
            <span className="muted small">{e.light === 'ready' ? 'Open' : 'Settings'}</span>
          </button>
        ))}
        <button className="stream-row" onClick={() => dismiss(() => { location.hash = href.radio(); })}>
          <span className="light ready" aria-hidden="true" />
          <Icon name="radio" size={22} />
          <span className="grow"><span className="strong">Radio & Podcasts</span><span className="muted small">Free, nothing to set up</span></span>
          <span className="muted small">Open</span>
        </button>
      </div>
      <p className="muted small stream-legend">
        <span><span className="light ready" /> on</span>
        <span><span className="light setup" /> on, not set up</span>
        <span><span className="light off" /> off</span>
      </p>
      <p className="muted small">Search already looks through every service that's on.</p>
      <button className="pill guide-link" onClick={() => dismiss(() => { location.hash = href.guide('index'); })}><Icon name="help" size={16} /> How to set up a service</button>
    </Sheet>
  );
}

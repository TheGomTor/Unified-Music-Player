import { useEffect, useState } from 'react';
import type { Track } from '@ump/core';
import { backend } from '../backend';
import { Icon } from '../ui/icons';

export const PROVIDER_LABEL: Record<string, string> = { local: 'Local', mock: 'Demo stream', subsonic: 'Subsonic', jellyfin: 'Jellyfin', emby: 'Emby', funkwhale: 'Funkwhale', plex: 'Plex', gdrive: 'Google Drive', onedrive: 'OneDrive', youtube: 'YouTube', spotify: 'Spotify', tidal: 'TIDAL', soundcloud: 'SoundCloud', audius: 'Audius', mixcloud: 'Mixcloud', radio: 'Radio', podcast: 'Podcast' };

export function SourceBadge({ track, compact = false }: { track: Pick<Track, 'kind' | 'providerId'>; compact?: boolean }) {
  const label = PROVIDER_LABEL[track.providerId] ?? track.providerId;
  return (
    <span className={`badge badge-${track.kind}`} title={`${track.kind === 'local' ? 'Local file' : 'Streaming'} · ${label}`}>
      <span aria-hidden>{track.providerId === 'youtube' ? '▶' : track.providerId === 'spotify' ? '●' : track.providerId === 'tidal' ? '◆' : track.providerId === 'soundcloud' ? '☁' : track.providerId === 'audius' ? '♫' : track.providerId === 'mixcloud' ? '◎' : track.providerId === 'radio' ? '📻' : track.providerId === 'podcast' ? '🎙' : track.kind === 'local' ? '💾' : '☁'}</span>
      {!compact && <span>{label}</span>}
    </span>
  );
}

/** Tiny phone/cloud mark showing where a song comes from. */
export function SourceIcon({ track }: { track: Pick<Track, 'kind' | 'providerId'> }) {
  const label = PROVIDER_LABEL[track.providerId] ?? track.providerId;
  const icon = track.providerId === 'youtube' ? 'youtube' : track.providerId === 'spotify' ? 'spotify' : track.providerId === 'tidal' ? 'tidal' : track.providerId === 'soundcloud' ? 'soundcloud' : track.providerId === 'audius' ? 'audius' : track.providerId === 'mixcloud' ? 'mixcloud' : track.kind === 'local' ? 'phone' : 'cloud';
  return <span className={`src-icon src-${track.kind}`} title={label} aria-label={label}><Icon name={icon} size={13} strokeWidth={2.4} /></span>;
}

/** Cover art; `size="fill"` stretches to its (square) container. */
export function Artwork({ track, size = 40, className = '' }: { track: Track | null; size?: number | 'fill'; className?: string }) {
  const [failed, setFailed] = useState(false);
  const big = size === 'fill' || size > 100;
  const wanted = track && track.hasArtwork !== false ? backend.artworkUrl(track, big ? 512 : 160) : null;
  const url = failed ? null : wanted;
  useEffect(() => setFailed(false), [track?.id, wanted]); // a new address (e.g. a changed cover) gets a fresh try
  return (
    <div className={`art ${size === 'fill' ? 'art-fill ' : ''}${className}`} style={size === 'fill' ? undefined : { width: size, height: size }}>
      {url ? <img src={url} alt="" loading={size === 'fill' ? 'eager' : 'lazy'} decoding="async" draggable={false} onError={() => setFailed(true)} /> : <Icon name="note" size={size === 'fill' ? 40 : Math.max(14, Math.round(size * 0.38))} />}
    </div>
  );
}

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

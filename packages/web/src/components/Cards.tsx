import type { ReactNode } from 'react';
import type { AlbumSummary, ArtistSummary, PlaylistArt, PlaylistSource, PlaylistSummary, SmartSummary, Track } from '@ump/core';
import { Artwork } from './common';
import { Icon } from '../ui/icons';
import { href } from '../ui/router';

/** Horizontal scrolling row with a heading ("Recently played", ...). */
export function Shelf({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="shelf">
      <div className="shelf-head"><h2>{title}</h2>{action}</div>
      <div className="shelf-row">{children}</div>
    </section>
  );
}

export function AlbumCard({ a, showArtist = true, selected, onToggle }: { a: AlbumSummary; showArtist?: boolean; selected?: boolean; onToggle?: () => void }) {
  if (onToggle) {
    // Selection mode: a tap ticks the album instead of opening it.
    return (
      <button className={`card selectable${selected ? ' ticked' : ''}`} role="checkbox" aria-checked={!!selected} aria-label={`${a.album} by ${a.artist}`} onClick={onToggle}>
        <span className="card-art-wrap">
          <Artwork track={a.cover} size="fill" />
          <span className={`trow-check card-check${selected ? ' on' : ''}`} aria-hidden="true">{selected && <Icon name="check" size={16} strokeWidth={3} />}</span>
        </span>
        <span className="card-title ellipsis">{a.album}</span>
        <span className="card-sub ellipsis">{showArtist ? a.artist : [a.year, `${a.trackCount} song${a.trackCount === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}</span>
      </button>
    );
  }
  return (
    <a className="card" href={href.album(a.artist, a.album)}>
      <Artwork track={a.cover} size="fill" />
      <span className="card-title ellipsis">{a.album}</span>
      <span className="card-sub ellipsis">{showArtist ? a.artist : [a.year, `${a.trackCount} song${a.trackCount === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}</span>
    </a>
  );
}

export function ArtistCard({ a }: { a: ArtistSummary }) {
  return (
    <a className="card artist-card" href={href.artist(a.name)}>
      <Artwork track={a.cover} size="fill" className="round" />
      <span className="card-title ellipsis">{a.name}</span>
      <span className="card-sub">Artist</span>
    </a>
  );
}

export function TrackCard({ t, onPlay }: { t: Track; onPlay: () => void }) {
  return (
    <button className="card" onClick={onPlay}>
      <span className="card-art-wrap"><Artwork track={t} size="fill" /><span className="card-play"><Icon name="play" size={20} /></span></span>
      <span className="card-title ellipsis">{t.title}</span>
      <span className="card-sub ellipsis">{t.artist}</span>
    </button>
  );
}

/** Playlists get a colored tile derived from their name (no network needed). */
export function playlistHue(name: string) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

/**
 * Playlist cover: generated from its songs (a 2×2 mosaic of covers from its most common genre, or
 * one cover when there are fewer albums), else a coloured tile from the name.
 */
/** "Spotify" / "YouTube" for a playlist imported from there. */
export const SOURCE_NAME = { spotify: 'Spotify', youtube: 'YouTube', soundcloud: 'SoundCloud', shared: 'Shared' } as const;

/** Small mark on an imported playlist's cover. */
function SourceMark({ source, smart }: { source?: PlaylistSource; smart?: boolean }) {
  if (smart) return <span className="pl-source smart" title="Smart playlist: fills itself from rules"><Icon name="sparkle" size={14} /></span>;
  if (!source) return null;
  return <span className={`pl-source ${source.service}`} title={source.service === 'shared' ? 'Shared playlist' : `Imported from ${SOURCE_NAME[source.service]}`}><Icon name={source.service} size={14} /></span>;
}

export function PlaylistTile({ name, size = 'fill', art, source, smart }: { name: string; size?: number | 'fill'; art?: PlaylistArt | null; source?: PlaylistSource; smart?: boolean }) {
  const h = playlistHue(name);
  const covers = art?.covers ?? [];
  if (covers.length) {
    const tiles = covers.length >= 4 ? covers.slice(0, 4) : covers.slice(0, 1);
    return (
      <span className={`pl-tile pl-art${tiles.length === 4 ? ' mosaic' : ''}`} style={size === 'fill' ? undefined : { width: size, height: size }}
        title={art?.genre ? `Mostly ${art.genre}` : undefined}>
        {tiles.map((t) => <Artwork key={t.id} track={t} size="fill" />)}
        <SourceMark source={source} smart={smart} />
      </span>
    );
  }
  return (
    <span className="pl-tile" style={{ background: `linear-gradient(135deg, hsl(${h} 70% 55%), hsl(${(h + 50) % 360} 65% 35%))`, ...(size === 'fill' ? {} : { width: size, height: size }) }}>
      <Icon name="note" size={size === 'fill' ? 34 : Math.round(size * 0.42)} />
      <SourceMark source={source} smart={smart} />
    </span>
  );
}

export function SmartCard({ p }: { p: SmartSummary }) {
  return (
    <a className="card" href={href.smart(p.id)}>
      <PlaylistTile name={p.name} art={p.art} smart />
      <span className="card-title ellipsis">{p.name}</span>
      <span className="card-sub">Smart · {p.trackCount} song{p.trackCount === 1 ? '' : 's'}</span>
    </a>
  );
}

export function PlaylistCard({ p }: { p: PlaylistSummary }) {
  return (
    <a className="card" href={href.playlist(p.id)}>
      <PlaylistTile name={p.name} art={p.art} source={p.source} />
      <span className="card-title ellipsis">{p.name}</span>
      <span className="card-sub">{p.source ? `${SOURCE_NAME[p.source.service]} · ` : ''}{p.trackCount} song{p.trackCount === 1 ? '' : 's'}</span>
    </a>
  );
}

/** A list row linking somewhere (artist, playlist), with leading art. */
export function LinkRow({ to, art, title, sub, trailing }: { to: string; art: ReactNode; title: string; sub?: string; trailing?: ReactNode }) {
  return (
    <a className="link-row" href={to}>
      {art}
      <span className="trow-text"><span className="trow-title">{title}</span>{sub && <span className="trow-sub">{sub}</span>}</span>
      {trailing ?? <Icon name="chevronRight" size={18} className="muted" />}
    </a>
  );
}

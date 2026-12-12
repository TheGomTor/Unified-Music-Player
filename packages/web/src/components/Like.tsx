import type { Track } from '@ump/core';
import { useAppData } from '../AppData';
import { Icon } from '../ui/icons';

/** Heart for one song: like/unlike (YouTube songs join the library when liked). */
export function LikeButton({ track, size = 24 }: { track: Track; size?: number }) {
  const { isLiked, setLiked } = useAppData();
  const on = isLiked(track.id);
  return (
    <button className={`icon-btn heart${on ? ' on' : ''}`} aria-pressed={on} aria-label={on ? 'Remove from Liked songs' : 'Like'}
      onClick={(e) => { e.stopPropagation(); void setLiked([track], !on); }} onPointerDown={(e) => e.stopPropagation()}>
      <Icon name={on ? 'heartFill' : 'heart'} size={size} />
    </button>
  );
}

/** Heart for an album; liking a YouTube album saves its songs to the library. */
export function AlbumLikeButton({ album, artist, tracks = [] }: { album: string; artist: string; tracks?: Track[] }) {
  const { isAlbumLiked, setAlbumLiked } = useAppData();
  const on = isAlbumLiked(album, artist);
  return (
    <button className={`icon-btn heart${on ? ' on' : ''}`} aria-pressed={on} aria-label={on ? 'Remove from Liked albums' : 'Like album'}
      onClick={() => void setAlbumLiked(album, artist, !on, tracks)}>
      <Icon name={on ? 'heartFill' : 'heart'} size={26} />
    </button>
  );
}

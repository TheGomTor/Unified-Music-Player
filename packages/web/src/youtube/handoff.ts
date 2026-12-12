import { isYouTubeTrack, type Track } from '@ump/core';
import { nativePlayback } from '../backend/native';

/** YouTube Music links: the YouTube Music app opens them when installed (it can play in the background with Premium). */
export const youtubeMusicSongUrl = (videoId: string) => `https://music.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
export const youtubeMusicAlbumUrl = (playlistId: string) => `https://music.youtube.com/playlist?list=${encodeURIComponent(playlistId)}`;

export async function openInYouTubeMusic(url: string): Promise<boolean> {
  if (nativePlayback) return (await nativePlayback.openYouTube({ url })).opened;
  window.open(url, '_blank', 'noopener');
  return true;
}

export const canHandOff = (t: Track | null | undefined): t is Track => Boolean(t && isYouTubeTrack(t));

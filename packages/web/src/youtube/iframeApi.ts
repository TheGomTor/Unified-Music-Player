/**
 * Loader for YouTube's official IFrame Player API (https://www.youtube.com/iframe_api).
 * Typed minimally to avoid a dependency on @types/youtube.
 */
export const YTState = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 } as const;

export interface YTPlayer {
  loadVideoById(id: string | { videoId: string; startSeconds?: number }): void;
  cueVideoById(id: string | { videoId: string; startSeconds?: number }): void;
  playVideo(): void;
  pauseVideo(): void;
  stopVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  setVolume(volume: number): void;
  setPlaybackRate?(rate: number): void;
  mute(): void;
  unMute(): void;
  getPlayerState(): number;
  destroy(): void;
}

export interface YTPlayerOptions {
  videoId?: string;
  width?: string | number;
  height?: string | number;
  playerVars?: Record<string, string | number>;
  events?: {
    onReady?: (e: { target: YTPlayer }) => void;
    onStateChange?: (e: { data: number; target: YTPlayer }) => void;
    onError?: (e: { data: number; target: YTPlayer }) => void;
  };
}

interface YTNamespace { Player: new (el: HTMLElement | string, opts: YTPlayerOptions) => YTPlayer }

declare global {
  interface Window { YT?: YTNamespace; onYouTubeIframeAPIReady?: () => void }
}

let loading: Promise<YTNamespace> | null = null;

export function loadYouTubeApi(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (loading) return loading;
  loading = new Promise<YTNamespace>((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(window.YT!); };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.async = true;
    s.onerror = () => { loading = null; s.remove(); reject(new Error('Could not load the YouTube player. Check your internet connection.')); };
    document.head.appendChild(s);
  });
  return loading;
}

/** Player error codes → message (https://developers.google.com/youtube/iframe_api_reference#onError). */
export function playerErrorMessage(code: number): string {
  switch (code) {
    case 2: return 'YouTube could not play this video (invalid id).';
    case 5: return 'This video can\'t be played in the embedded player.';
    case 100: return 'This video was removed or made private.';
    case 101: case 150: return 'The owner doesn\'t allow this video to play outside YouTube.';
    case 152: case 153: return 'YouTube refused to play inside the app (player configuration error).';
    default: return `YouTube player error ${code}.`;
  }
}

/** Errors that only affect one video, so moving on to the next result makes sense. */
export const isPerVideoError = (code: number) => code === 2 || code === 5 || code === 100 || code === 101 || code === 150;

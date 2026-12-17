import { describe, it, expect } from 'vitest';
import { pickYouTubeReplacement, replacementQuery, youtubeToTrack, type YouTubeVideo } from '../src';

const v = (videoId: string, title: string, channel: string, durationSec: number | null): YouTubeVideo =>
  ({ videoId, title, artist: channel, channelTitle: channel, durationSec, thumbnailUrl: null, publishedAt: '1987-09-01T00:00:00Z' });

describe('another copy of a blocked YouTube song', () => {
  const blocked = { ...youtubeToTrack(v('AAA', 'Heaven Is A Place On Earth', 'Belinda Carlisle', 247)), album: 'Heaven on Earth', trackNo: 1 };

  it('searches by artist and title', () => {
    expect(replacementQuery(blocked)).toBe('Belinda Carlisle Heaven Is A Place On Earth');
  });

  it('picks the same song from another upload, closest length first', () => {
    const got = pickYouTubeReplacement(blocked, [
      v('AAA', 'Heaven Is A Place On Earth', 'Belinda Carlisle', 247), // the blocked one itself
      v('BBB', 'Belinda Carlisle - Heaven Is A Place On Earth (Official Video)', 'BelindaCarlisleVEVO', 252),
      v('CCC', 'Heaven Is A Place On Earth', 'Belinda Carlisle - Topic', 248),
      v('DDD', 'Heaven Is A Place On Earth (Cover)', 'Someone Else', 247),
    ]);
    expect(got?.id).toBe('youtube:CCC');
    // Keeps its place in the album it was saved from.
    expect(got?.album).toBe('Heaven on Earth');
    expect(got?.trackNo).toBe(1);
  });

  it('refuses other songs, other artists and very different lengths', () => {
    expect(pickYouTubeReplacement(blocked, [
      v('EEE', 'Heaven Is A Place On Earth (Live in Sydney)', 'Belinda Carlisle', 320),
      v('FFF', 'Mad About You', 'Belinda Carlisle', 247),
      v('GGG', 'Heaven Is A Place On Earth', 'A Tribute Band', 247),
    ])).toBeNull();
  });
});

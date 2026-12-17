import { describe, expect, it } from 'vitest';
import {
  episodeToTrack, followShow, markPlayed, newEpisodes, noteProgress, parseDurationText, parseFeed, parsePodcastSearch,
  resumePosition, xmlText, type FollowedShow, type ProgressMap,
} from '../src/podcast';
import { parseCountries, parseStations, pushStation, stationToTrack } from '../src/stations';

const FEED = `<?xml version="1.0"?>
<rss xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel>
  <title><![CDATA[Tom & Jerry's Show]]></title>
  <itunes:author>Tom &amp; Jerry</itunes:author>
  <itunes:image href="https://ex.com/show.jpg"/>
  <item><title>Older one</title><guid isPermaLink="false">ep-1</guid>
    <pubDate>Mon, 01 Dec 2026 10:00:00 GMT</pubDate>
    <enclosure url="https://ex.com/1.mp3" length="1" type="audio/mpeg"/><itunes:duration>1:02:03</itunes:duration></item>
  <item><title>Newest &#8211; part 2</title><guid>ep-2</guid>
    <pubDate>Wed, 10 Dec 2026 10:00:00 GMT</pubDate>
    <enclosure type="audio/mpeg" url='https://ex.com/2.mp3?a=1&amp;b=2'/><itunes:duration>754</itunes:duration>
    <itunes:image href="https://ex.com/2.jpg"/></item>
  <item><title>Video</title><guid>v</guid><enclosure url="https://ex.com/v.mp4" type="video/mp4"/></item>
  <item><title>No audio</title><guid>n</guid></item>
</channel></rss>`;

describe('podcast feeds', () => {
  it('reads the show and its audio episodes, newest first', () => {
    const { show, episodes } = parseFeed(FEED, 'https://ex.com/feed');
    expect(show).toEqual({ feedUrl: 'https://ex.com/feed', title: "Tom & Jerry's Show", author: 'Tom & Jerry', artworkUrl: 'https://ex.com/show.jpg' });
    expect(episodes.map((e) => e.title)).toEqual(['Newest – part 2', 'Older one']);
    expect(episodes[0].url).toBe('https://ex.com/2.mp3?a=1&b=2');
    expect(episodes[0].durationSec).toBe(754);
    expect(episodes[0].artworkUrl).toBe('https://ex.com/2.jpg');
    expect(episodes[1].durationSec).toBe(3723);
    expect(episodes[1].artworkUrl).toBe('https://ex.com/show.jpg');
    // Stable ids: the same feed gives the same ids.
    expect(parseFeed(FEED, 'https://ex.com/feed').episodes[0].id).toBe(episodes[0].id);
    expect(episodes[0].id).toMatch(/^podcast:[0-9a-f]{20}$/);
  });

  it('turns an episode into a playable track', () => {
    const e = parseFeed(FEED, 'https://ex.com/feed').episodes[0];
    const t = episodeToTrack(e);
    expect(t).toMatchObject({ id: e.id, providerId: 'podcast', title: 'Newest – part 2', artist: "Tom & Jerry's Show", url: e.url, durationSec: 754 });
    expect(`${t.providerId}:${t.sourceId}`).toBe(t.id);
  });

  it('parses durations and XML text', () => {
    expect(parseDurationText('45:07')).toBe(2707);
    expect(parseDurationText('3600.4')).toBe(3600);
    expect(parseDurationText('soon')).toBeNull();
    expect(xmlText('<p>a &lt;b&gt;</p> <![CDATA[<i>x</i> & y]]>')).toBe('a <b> x & y');
  });

  it('reads Apple podcast search results', () => {
    const shows = parsePodcastSearch({ results: [
      { collectionName: 'One', artistName: 'A', feedUrl: 'https://f/1', artworkUrl600: 'https://a/1.jpg' },
      { collectionName: 'No feed', artistName: 'B' },
      { collectionName: 'Dup', feedUrl: 'https://f/1' },
    ] });
    expect(shows).toEqual([{ feedUrl: 'https://f/1', title: 'One', author: 'A', artworkUrl: 'https://a/1.jpg' }]);
  });
});

describe('where you stopped', () => {
  it('resumes, then marks played near the end', () => {
    let p: ProgressMap = {};
    p = noteProgress(p, 'podcast:a', 3, 1000, 1);
    expect(resumePosition(p, 'podcast:a')).toBeUndefined();
    p = noteProgress(p, 'podcast:a', 400.7, 1000, 2);
    expect(resumePosition(p, 'podcast:a')).toBe(400);
    p = noteProgress(p, 'podcast:a', 975, 1000, 3);
    expect(p['podcast:a'].played).toBe(true);
    expect(resumePosition(p, 'podcast:a')).toBeUndefined();
    p = markPlayed(p, 'podcast:a', false, 4);
    expect(p['podcast:a']).toMatchObject({ played: false, pos: 0, dur: 1000 });
  });

  it('only counts episodes after following as new, until played', () => {
    const { show, episodes } = parseFeed(FEED, 'https://ex.com/feed');
    const older = episodes.filter((e) => e.title === 'Older one');
    let shows: FollowedShow[] = followShow([], show, older, 10);
    expect(followShow(shows, show, episodes)).toBe(shows);
    const all = { [show.feedUrl]: episodes };
    expect(newEpisodes(shows, all, {}).map((e) => e.title)).toEqual(['Newest – part 2']);
    expect(newEpisodes(shows, all, markPlayed({}, episodes[0].id, true))).toEqual([]);
    shows = shows.map((s) => ({ ...s, newSince: Date.now() }));
    expect(newEpisodes(shows, all, {})).toEqual([]);
  });
});

describe('internet radio', () => {
  it('reads stations, leaving out broken, HLS and duplicate ones', () => {
    const s = parseStations([
      { stationuuid: 'u1', name: ' Jazz  FM ', url: 'http://x/old', url_resolved: 'https://x/jazz', favicon: 'https://x/i.png', country: 'Australia', countrycode: 'au', tags: 'jazz, smooth', codec: 'MP3', bitrate: 128, lastcheckok: 1 },
      { stationuuid: 'u1', name: 'Dup', url: 'https://x/d' },
      { stationuuid: 'u2', name: 'Broken', url: 'https://x/b', lastcheckok: 0 },
      { stationuuid: 'u3', name: 'HLS', url: 'https://x/h.m3u8', hls: 1 },
      { stationuuid: 'u4', name: 'No url', url: 'ftp://x' },
    ]);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ uuid: 'u1', name: 'Jazz FM', url: 'https://x/jazz', countryCode: 'AU', tags: ['jazz', 'smooth'] });
    const t = stationToTrack(s[0]);
    expect(t).toMatchObject({ id: 'radio:u1', providerId: 'radio', durationSec: null, url: 'https://x/jazz', artworkUrl: 'https://x/i.png', artist: 'Australia · jazz, smooth' });
    expect(pushStation([s[0], { ...s[0], uuid: 'u9' }], s[0]).map((x) => x.uuid)).toEqual(['u1', 'u9']);
  });

  it('reads countries, most stations first', () => {
    expect(parseCountries([{ name: 'A', iso_3166_1: 'aa', stationcount: 2 }, { name: 'B', iso_3166_1: 'BB', stationcount: 9 }, { name: 'X', iso_3166_1: '', stationcount: 5 }]).map((c) => c.code)).toEqual(['BB', 'AA']);
  });
});

import { parseRadioServers, radioHostOrder, RADIO_BROWSER_ANY } from '../src/stations';
describe('radio-browser servers', () => {
  it('keeps only its own server names, once each', () => {
    expect(parseRadioServers([{ name: 'de2.api.radio-browser.info', ip: '1' }, { name: 'DE2.api.radio-browser.info', ip: '2' },
      { name: 'evil.example.com' }, { name: 'all.api.radio-browser.info' }, { name: 'fi1.api.radio-browser.info' }, null])).toEqual(['de2.api.radio-browser.info', 'fi1.api.radio-browser.info']);
    expect(parseRadioServers({})).toEqual([]);
  });
  it('tries the last good one first, then the listed, then the built-in ones, then any', () => {
    const order = radioHostOrder('fi1.api.radio-browser.info', ['de2.api.radio-browser.info', 'xx9.api.radio-browser.info']);
    expect(order.slice(0, 3)).toEqual(['fi1.api.radio-browser.info', 'de2.api.radio-browser.info', 'xx9.api.radio-browser.info']);
    expect(order).toContain('de1.api.radio-browser.info');
    expect(order.at(-1)).toBe(RADIO_BROWSER_ANY);
    expect(new Set(order).size).toBe(order.length);
    expect(radioHostOrder('https://evil.example.com', null)[0]).toBe('de1.api.radio-browser.info');
  });
});

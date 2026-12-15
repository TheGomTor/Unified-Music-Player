import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { File } from 'node-taglib-sharp';
import type { Track } from '@ump/core';
import { openDatabase } from '../src/db';
import { LibraryRepository } from '../src/library/repository';
import { LocalFileProvider } from '../src/providers/local';
import { LyricsService } from '../src/lyrics';
import { fixtureLibrary } from './helpers';

const lrclib = (body: unknown, status = 200) => {
  const calls: string[] = [];
  const fn = (async (url: string) => { calls.push(url); return new Response(JSON.stringify(body), { status }); }) as unknown as typeof fetch;
  return { fn, calls };
};

describe('lyrics', () => {
  it('reads a .lrc file next to the song, else lyrics in its tags', async () => {
    const repo = new LibraryRepository(openDatabase(':memory:'));
    const p = new LocalFileProvider(fixtureLibrary(), repo);
    await p.refresh(repo);
    const tracks = repo.query({ source: 'local' }).tracks;
    const mp3 = tracks.find((t) => t.format === 'mp3')!;
    const flac = tracks.find((t) => t.format === 'flac')!;
    const mp3Path = repo.getRecord(mp3.id)!.path!;
    fs.writeFileSync(mp3Path.replace(/\.mp3$/, '.lrc'), '[00:01.00]From the lrc file\n');
    expect(await p.readLyrics(mp3.sourceId)).toEqual({ text: '[00:01.00]From the lrc file\n', source: 'lrc' });

    const flacPath = repo.getRecord(flac.id)!.path!;
    expect(await p.readLyrics(flac.sourceId)).toBeNull();
    const f = File.createFromPath(flacPath);
    f.tag.lyrics = 'Line one\nLine two';
    f.save();
    f.dispose();
    expect(await p.readLyrics(flac.sourceId)).toEqual({ text: 'Line one\nLine two', source: 'file' });
  });

  it('looks songs up on LRCLIB once, remembers "not found", and can be switched off', async () => {
    const db = openDatabase(':memory:');
    const track: Track = { id: 'subsonic:1', providerId: 'subsonic', sourceId: '1', kind: 'streaming', title: 'Song (Official Video)', artist: 'Band', album: 'LP', durationSec: 180, hasArtwork: false };
    const found = lrclib({ syncedLyrics: '[00:02.00]Hello', plainLyrics: 'Hello' });
    const svc = new LyricsService(db, { online: true, fetch: found.fn });
    expect(await svc.get(track, undefined)).toMatchObject({ status: 'found', lyrics: { synced: true, source: 'lrclib' } });
    expect(found.calls[0]).toContain('track_name=Song&');
    expect(await svc.get(track, undefined)).toMatchObject({ status: 'found' });
    expect(found.calls.length).toBe(1); // cached

    let now = Date.parse('2026-06-01T00:00:00Z');
    const missing = lrclib([], 200);
    const svc2 = new LyricsService(db, { online: true, fetch: missing.fn, now: () => now });
    const other = { ...track, id: 'subsonic:2', sourceId: '2', album: '' };
    expect((await svc2.get(other, undefined)).status).toBe('none');
    expect((await svc2.get(other, undefined)).status).toBe('none');
    expect(missing.calls.length).toBe(1);
    now += 31 * 24 * 3600 * 1000;
    await svc2.get(other, undefined);
    expect(missing.calls.length).toBe(2); // asked again after 30 days

    const failing = new LyricsService(db, { online: true, fetch: lrclib({}, 503).fn });
    expect((await failing.get({ ...track, id: 'subsonic:3' }, undefined))).toMatchObject({ status: 'error', message: expect.stringContaining('503') });
    expect((await new LyricsService(db, { online: false }).get({ ...track, id: 'subsonic:4' }, undefined)).status).toBe('off');
  });
  it('keeps a picked or added song\'s lyrics across restarts, and goes back to automatic', async () => {
    const db = openDatabase(':memory:');
    const track: Track = { id: 'subsonic:9', providerId: 'subsonic', sourceId: '9', kind: 'streaming', title: 'Song', artist: 'Band', album: 'LP', durationSec: 180, hasArtwork: false };
    const net = lrclib({ syncedLyrics: '[00:02.00]Wrong', plainLyrics: 'Wrong' });
    const svc = new LyricsService(db, { online: true, fetch: net.fn });
    expect((await svc.get(track, undefined)).lyrics?.lines[0].text).toBe('Wrong');
    expect(await svc.pick(track, undefined, { source: 'mine', text: 'Right' })).toMatchObject({ picked: true, lyrics: { source: 'mine' } });
    const later = new LyricsService(db, { online: true, fetch: net.fn });
    expect((await later.get(track, undefined)).lyrics?.lines[0].text).toBe('Right');
    await expect(later.pick(track, undefined, { source: 'mine', text: '' })).rejects.toThrow();
    expect((await later.pick(track, undefined, null)).lyrics?.lines[0].text).toBe('Wrong');
    const search = lrclib([{ id: 3, trackName: 'Song', artistName: 'Band', duration: 180, plainLyrics: 'x' }]);
    expect(await new LyricsService(db, { online: true, fetch: search.fn }).search({ title: 'Song', artist: 'Band', durationSec: 180 })).toMatchObject([{ id: 3 }]);
    expect(search.calls[0]).toContain('/api/search?track_name=Song&artist_name=Band');
  });
});

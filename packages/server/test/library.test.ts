import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { openDatabase, type DB } from '../src/db';
import { LibraryRepository, toFtsQuery } from '../src/library/repository';
import { scanLibrary, walkAudioFiles, metadataFromPath, localSourceId } from '../src/library/scanner';
import { fixtureLibrary } from './helpers';

let db: DB;
let repo: LibraryRepository;
let root: string;

beforeEach(() => {
  db = openDatabase(':memory:');
  repo = new LibraryRepository(db);
  root = fixtureLibrary();
});

describe('walkAudioFiles', () => {
  it('finds supported formats recursively and skips hidden dirs and non-audio', async () => {
    const files = (await walkAudioFiles(root)).map((f) => path.relative(root, f));
    expect(files.map((f) => path.extname(f)).sort()).toEqual(['.flac', '.m4a', '.mp3', '.ogg', '.wav']);
    expect(files.some((f) => f.includes('.hidden'))).toBe(false);
    expect(files.some((f) => f.endsWith('.txt'))).toBe(false);
  });

  it('does not loop on symlink cycles', async () => {
    fs.symlinkSync(root, path.join(root, 'Misc', 'loop'));
    const files = await walkAudioFiles(root);
    expect(files).toHaveLength(5);
  });
});

describe('scanLibrary', () => {
  it('indexes tags, duration, format and artwork', async () => {
    const r = await scanLibrary({ root, repo });
    expect(r.errors).toEqual([]);
    expect(r).toMatchObject({ filesSeen: 5, added: 5, updated: 0, unchanged: 0, removed: 0 });

    const page = repo.query({ limit: 50 });
    expect(page.total).toBe(5);
    const neon = page.tracks.find((t) => t.title === 'Neon Rain')!;
    expect(neon).toMatchObject({ artist: 'Aurora Lane', album: 'Night Drive', trackNo: 1, year: 2021, genre: 'Synthwave', format: 'mp3', kind: 'local', providerId: 'local', hasArtwork: true });
    expect(neon.durationSec).toBeGreaterThan(1.8);
    expect(neon.durationSec).toBeLessThan(2.3);
    expect(neon.id).toBe(`local:${localSourceId(root, path.join(root, 'Aurora Lane/Night Drive/01 - Neon Rain.mp3'))}`);

    const flac = page.tracks.find((t) => t.format === 'flac')!;
    expect(flac).toMatchObject({ title: 'Coastline', trackNo: 2, genre: 'Synthwave', replayGainDb: -6.5 });
    // Ogg file is named without a track number, so trackNo must come from the tag
    expect(page.tracks.find((t) => t.format === 'ogg')!.trackNo).toBe(4);
    expect(page.tracks.find((t) => t.format === 'ogg')).toMatchObject({ title: 'Déjà Vu (Live)', artist: 'Café Strings' });
    // m4a without embedded art picks up folder cover.png
    expect(page.tracks.find((t) => t.format === 'm4a')).toMatchObject({ title: 'Episode One', hasArtwork: true });

    const rec = repo.getRecord(neon.id)!;
    const art = repo.getArtwork(rec.artwork_hash!)!;
    expect(art.mime).toBe('image/png');
    expect(Buffer.from(art.data).subarray(1, 4).toString()).toBe('PNG');
  });

  it('falls back to path-derived metadata for untagged files', async () => {
    await scanLibrary({ root, repo });
    const wav = repo.query({ q: 'field' }).tracks[0];
    expect(wav).toMatchObject({ title: 'field-recording', album: 'Misc', artist: 'Unknown Artist', format: 'wav', hasArtwork: false });
  });

  it('is incremental: unchanged files are skipped, modified re-read, deleted pruned, new added', async () => {
    await scanLibrary({ root, repo });
    const again = await scanLibrary({ root, repo });
    expect(again).toMatchObject({ added: 0, updated: 0, unchanged: 5, removed: 0 });

    const wav = path.join(root, 'Misc/field-recording.wav');
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(wav, later, later);
    fs.rmSync(path.join(root, 'Misc/Podcast/Episode One.m4a'));
    fs.copyFileSync(wav, path.join(root, 'Misc/copy.wav'));

    const r = await scanLibrary({ root, repo });
    expect(r).toMatchObject({ added: 1, updated: 1, unchanged: 3, removed: 1 });
    expect(repo.query().total).toBe(5);
    expect(repo.query({ q: 'episode' }).total).toBe(0);
  });

  it('keeps ids stable across rescans and fresh databases', async () => {
    await scanLibrary({ root, repo });
    const ids1 = repo.query().tracks.map((t) => t.id).sort();
    const repo2 = new LibraryRepository(openDatabase(':memory:'));
    await scanLibrary({ root, repo: repo2 });
    expect(repo2.query().tracks.map((t) => t.id).sort()).toEqual(ids1);
  });

  it('does not wipe the index when the music dir is missing (e.g. unmounted drive)', async () => {
    await scanLibrary({ root, repo });
    const r = await scanLibrary({ root: path.join(root, 'nope'), repo });
    expect(r.errors[0].error).toMatch(/unavailable/);
    expect(repo.query().total).toBe(5);
  });

  it('records parse errors without aborting the scan', async () => {
    fs.writeFileSync(path.join(root, 'Misc/broken.flac'), 'definitely not flac');
    const r = await scanLibrary({ root, repo });
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0].path).toMatch(/broken\.flac$/);
    expect(r.added).toBe(5);
  });

  it('reports progress', async () => {
    const phases: string[] = [];
    await scanLibrary({ root, repo, onProgress: (p) => phases.push(p.phase) });
    expect(phases[0]).toBe('walking');
    expect(phases.at(-1)).toBe('done');
    expect(phases.filter((p) => p === 'parsing')).toHaveLength(5);
  });
});

describe('search & browse', () => {
  beforeEach(async () => {
    await scanLibrary({ root, repo });
    repo.upsertMany([
      { providerId: 'mock', sourceId: 's1', kind: 'streaming', title: 'Stream Song', artist: 'Aurora Lane', album: 'Live', durationSec: 10 },
    ], repo.nextGeneration('mock'));
  });

  it('filters by source', () => {
    expect(repo.query({ source: 'all' }).total).toBe(6);
    expect(repo.query({ source: 'local' }).total).toBe(5);
    expect(repo.query({ source: 'streaming' }).tracks.map((t) => t.title)).toEqual(['Stream Song']);
  });

  it('searches across title/artist/album with prefix, diacritic-insensitive matching', () => {
    expect(repo.query({ q: 'aurora' }).total).toBe(3);
    expect(repo.query({ q: 'aurora', source: 'local' }).total).toBe(2);
    expect(repo.query({ q: 'deja' }).tracks[0].title).toBe('Déjà Vu (Live)');
    expect(repo.query({ q: 'cafe str' }).total).toBe(1);
    expect(repo.query({ q: 'neo ra' }).tracks[0].title).toBe('Neon Rain');
    expect(repo.query({ q: 'zzzz' }).total).toBe(0);
  });

  it('ranks title matches above artist/album matches', () => {
    repo.upsertMany([{ providerId: 'mock', sourceId: 's2', kind: 'streaming', title: 'Other', artist: 'Coastline Band', album: 'X', durationSec: 1 }], 99);
    expect(repo.query({ q: 'coastline' }).tracks[0].title).toBe('Coastline');
  });

  it('treats FTS syntax in user input as literal text', () => {
    expect(() => repo.query({ q: '"unbalanced AND (OR NEAR*' })).not.toThrow();
    expect(repo.query({ q: '!!!' }).total).toBe(0);
    expect(toFtsQuery('a "b"')).toBe('"a"* AND "b"*');
  });

  it('sorts by artist, album, disc, track and paginates', () => {
    const all = repo.query({ source: 'local' }).tracks.map((t) => t.title);
    expect(all.indexOf('Neon Rain')).toBeLessThan(all.indexOf('Coastline'));
    const p1 = repo.query({ limit: 2, offset: 0 });
    const p2 = repo.query({ limit: 2, offset: 2 });
    expect(p1.tracks).toHaveLength(2);
    expect(p1.total).toBe(6);
    expect(p2.tracks[0].id).not.toBe(p1.tracks[0].id);
  });

  it('reports stats per provider', () => {
    expect(repo.stats()).toEqual({ total: 6, local: 5, streaming: 1, byProvider: { local: 5, mock: 1 } });
  });
});

describe('metadataFromPath', () => {
  it('parses track numbers and artist/album folders', () => {
    expect(metadataFromPath('/m', '/m/Art/Alb/07 - Song Name.flac')).toEqual({ title: 'Song Name', trackNo: 7, album: 'Alb', artist: 'Art' });
    expect(metadataFromPath('/m', '/m/loose.mp3')).toEqual({ title: 'loose', trackNo: null, album: 'Unknown Album', artist: 'Unknown Artist' });
  });
});

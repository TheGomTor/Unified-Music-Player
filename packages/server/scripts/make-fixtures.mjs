#!/usr/bin/env node
/**
 * Generates a small library of real, tagged audio files with ffmpeg for tests and demos.
 * Usage: node packages/server/scripts/make-fixtures.mjs [outDir]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const FIXTURES = [
  { file: 'Aurora Lane/Night Drive/01 - Neon Rain.mp3', codec: ['-c:a', 'libmp3lame', '-b:a', '96k'], freq: 440, dur: 2,
    tags: { title: 'Neon Rain', artist: 'Aurora Lane', album: 'Night Drive', track: '1', date: '2021', genre: 'Synthwave' }, cover: true },
  { file: 'Aurora Lane/Night Drive/02 - Coastline.flac', codec: ['-c:a', 'flac'], freq: 523, dur: 2,
    tags: { title: 'Coastline', artist: 'Aurora Lane', album: 'Night Drive', track: '2', date: '2021', genre: 'Synthwave', REPLAYGAIN_TRACK_GAIN: '-6.50 dB' } },
  { file: 'Beyoncé Tribute/Sessions/Déjà Vu (Live).ogg', codec: ['-c:a', 'libvorbis', '-q:a', '2'], freq: 330, dur: 2,
    tags: { title: 'Déjà Vu (Live)', artist: 'Café Strings', album: 'Sessions', track: '4' } },
  { file: 'Misc/field-recording.wav', codec: ['-c:a', 'pcm_s16le'], freq: 220, dur: 1, tags: {} },
  { file: 'Misc/Podcast/Episode One.m4a', codec: ['-c:a', 'aac', '-b:a', '64k'], freq: 660, dur: 3,
    tags: { title: 'Episode One', artist: 'The Talkers', album: 'Podcast Season 1', track: '1' } },
];

function ff(args) {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });
}

export function makeFixtures(outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const cover = path.join(outDir, '.cover-src.png');
  ff(['-f', 'lavfi', '-i', 'color=c=0x7c3aed:s=64x64:d=1', '-frames:v', '1', cover]);
  for (const f of FIXTURES) {
    const out = path.join(outDir, f.file);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const meta = Object.entries(f.tags).flatMap(([k, v]) => ['-metadata', `${k}=${v}`]);
    const input = ['-f', 'lavfi', '-i', `sine=frequency=${f.freq}:duration=${f.dur}:sample_rate=44100`];
    if (f.cover) {
      ff([...input, '-i', cover, '-map', '0:a', '-map', '1:v', '-c:v', 'png', '-disposition:v', 'attached_pic',
        '-id3v2_version', '3', ...f.codec, ...meta, out]);
    } else {
      ff([...input, ...f.codec, ...meta, out]);
    }
  }
  // Folder art for the FLAC album sibling, a non-audio file, and a hidden dir that must be ignored.
  fs.copyFileSync(cover, path.join(outDir, 'Misc/Podcast/cover.png'));
  fs.writeFileSync(path.join(outDir, 'Misc/notes.txt'), 'not audio');
  fs.mkdirSync(path.join(outDir, '.hidden'), { recursive: true });
  fs.copyFileSync(path.join(outDir, FIXTURES[3].file), path.join(outDir, '.hidden/ignored.wav'));
  fs.rmSync(cover);
  return outDir;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = path.resolve(process.argv[2] ?? 'demo-music');
  makeFixtures(dir);
  console.log(`Wrote ${FIXTURES.length} audio fixtures to ${dir}`);
}

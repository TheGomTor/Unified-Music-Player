import { describe, expect, it } from 'vitest';
import { driveFileChanged, driveRecord, isDriveAudio } from '../src/drive';

describe('Google Drive helpers', () => {
  it('recognises audio files by type or extension, never folders or images', () => {
    expect(isDriveAudio({ name: 'a.mp3', mimeType: 'audio/mpeg' })).toBe(true);
    expect(isDriveAudio({ name: 'b.FLAC', mimeType: 'application/octet-stream' })).toBe(true);
    expect(isDriveAudio({ name: 'c.jpg', mimeType: 'image/jpeg' })).toBe(false);
    expect(isDriveAudio({ name: 'd.mp3', mimeType: 'application/vnd.google-apps.folder' })).toBe(false);
    expect(isDriveAudio({ name: 'notes.txt', mimeType: 'text/plain' })).toBe(false);
  });
  it('falls back to the file and folder name when tags are missing', () => {
    const f = { id: 'x', name: '07 Song.ogg', mimeType: 'audio/ogg', folder: 'Music/Live 99' };
    expect(driveRecord(f, null)).toMatchObject({ title: '07 Song', artist: 'Unknown Artist', album: 'Live 99', format: 'ogg', artworkRef: null, hasArtwork: false, path: 'Music/Live 99/07 Song.ogg', trackNo: null });
    expect(driveRecord(f, { title: ' ', artist: '<unknown>', albumArtist: 'AA', year: '0', track: '3/12', disc: '2/2' })).toMatchObject({ title: '07 Song', artist: 'AA', year: null, trackNo: 3, discNo: 2 });
  });
  it('rereads a file only when it changed', () => {
    expect(driveFileChanged({ modifiedTime: 'a', size: '1' }, { modifiedTime: 'a', size: '1' })).toBe(false);
    expect(driveFileChanged({ modifiedTime: 'b', size: '1' }, { modifiedTime: 'a', size: '1' })).toBe(true);
    expect(driveFileChanged({ modifiedTime: 'a', size: '1' }, undefined)).toBe(true);
  });
});

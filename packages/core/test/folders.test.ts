import { describe, it, expect } from 'vitest';
import { withSourceRoots, PHONE_ROOT, browseFolder, isRecordingFolder, cleanExcluded, cleanFolder, folderOfFile, folderTracks, inFolders, listMusicFolders, CatalogStore, type FolderFile, type Track } from '../src/index';

let n = 0;
const tr = (title: string, o: Partial<Track> = {}): Track => ({ id: `local:${++n}`, providerId: 'local', sourceId: String(n), kind: 'local', title, artist: 'A', album: 'X', durationSec: 1, hasArtwork: false, ...o });
const f = (folder: string, title: string, o: Partial<Track> = {}): FolderFile => ({ track: tr(title, o), folder });

describe('folders', () => {
  it('cleans paths and finds a file\'s folder', () => {
    expect(cleanFolder('/Music\\Rock//')).toBe('Music/Rock');
    expect(folderOfFile('Music/Rock/a.mp3')).toBe('Music/Rock');
    expect(folderOfFile('a.mp3')).toBe('');
    expect(inFolders('Music/Rock/Live', ['music/rock'])).toBe(true);
    expect(inFolders('Music/Rockabilly', ['Music/Rock'])).toBe(false);
    expect(cleanExcluded(['Music/Rock', 'Music', 'WhatsApp/', 'Music'])).toEqual(['Music', 'WhatsApp']);
  });

  const files = [
    f('Music/Rock', 'r2', { trackNo: 2 }), f('Music/Rock', 'r1', { trackNo: 1, hasArtwork: true }),
    f('Music/Rock/Live', 'live'), f('Music', 'loose'), f('Download', 'dl'),
  ];

  it('browses one level at a time, with counts and the folder above', () => {
    const top = browseFolder(files);
    expect(top).toMatchObject({ path: '', parent: null, totalTracks: 5, tracks: [] });
    expect(top.folders.map((x) => [x.name, x.trackCount])).toEqual([['Download', 1], ['Music', 4]]);
    const rock = browseFolder(files, 'music/rock');
    expect(rock.parent).toBe('Music');
    expect(rock.tracks.map((t) => t.title)).toEqual(['r1', 'r2']);
    expect(rock.folders).toMatchObject([{ path: 'Music/Rock/Live', name: 'Live', trackCount: 1 }]);
    expect(rock.totalTracks).toBe(3);
    expect(folderTracks(files, 'Music').map((t) => t.title)).toEqual(['loose', 'r1', 'r2', 'live']);
  });

  it('skips a lone top folder', () => {
    const v = browseFolder([f('storage/Music/A', 'a'), f('storage/Music/B', 'b')]);
    expect(v.path).toBe('storage/Music');
    expect(v.folders.map((x) => x.name)).toEqual(['A', 'B']);
  });

  it('lists music folders with what is switched off', () => {
    expect(listMusicFolders(files, ['Music/Rock'])).toEqual([
      { path: 'Download', trackCount: 1, excluded: false }, { path: 'Music', trackCount: 1, excluded: false },
      { path: 'Music/Rock', trackCount: 2, excluded: true }, { path: 'Music/Rock/Live', trackCount: 1, excluded: true },
    ]);
  });

  it('hides songs in switched-off folders from every catalog read', () => {
    const c = new CatalogStore();
    c.replaceProvider('local', [
      { providerId: 'local', sourceId: '1', kind: 'local', title: 'Keep', artist: 'A', album: 'X', durationSec: 1, path: 'Music/Keep.mp3' },
      { providerId: 'local', sourceId: '2', kind: 'local', title: 'Voice note', artist: 'A', album: 'X', durationSec: 1, path: 'WhatsApp/Media/Voice.opus' },
    ]);
    c.setHiddenFolders(['WhatsApp']);
    expect(c.browseTracks().map((t) => t.title)).toEqual(['Keep']);
    expect(c.get('local:2')).toBeNull();
    expect(c.folderFiles().map((x) => x.folder)).toEqual(['Music']);
    expect(c.folderFiles(true).map((x) => x.folder).sort()).toEqual(['Music', 'WhatsApp/Media']);
    c.setHiddenFolders([]);
    expect(c.browseTracks()).toHaveLength(2);
  });
});

describe('isRecordingFolder', () => {
  it('knows voice-note, recording and meeting folders, not music ones', () => {
    for (const f of ['Android/media/com.whatsapp/WhatsApp/Media/WhatsApp Voice Notes/202650', 'WhatsApp Business/Media/WhatsApp Business Voice Notes',
      'Recordings', 'Recordings/Call', 'Recordings/Voice Recorder', 'MIUI/sound_recorder', 'MIUI/sound_recorder/call_rec', 'Call recordings',
      'Music/Voice Recorder', 'Documents/Zoom/2026-12-15', 'Download/Microsoft Teams', 'Meet Recordings', 'Voice Memos']) expect(isRecordingFolder(f), f).toBe(true);
    for (const f of ['Music', 'Music/Recording Artists', 'Download', 'WhatsApp/Media/WhatsApp Audio', 'Music/Live Recordings 1999', 'Music/Zoom Out', 'Telegram/Telegram Audio'])
      expect(isRecordingFolder(f), f).toBe(false);
  });
});

describe('withSourceRoots', () => {
  const t = (id: string) => ({ id } as never);
  it('keeps phone folders at the top without cloud songs, else puts each source under its own folder', () => {
    const phone = [{ track: t('local:1'), folder: 'Music/Rock' }];
    expect(withSourceRoots(phone, [{ name: 'Google Drive', files: [] }])).toEqual(phone);
    const both = withSourceRoots(phone, [{ name: 'Google Drive', files: [{ track: t('gdrive:a'), folder: 'Music' }] }, { name: 'OneDrive', files: [] }]);
    expect(both.map((f) => f.folder)).toEqual([`${PHONE_ROOT}/Music/Rock`, 'Google Drive/Music']);
  });
});

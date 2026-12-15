import { describe, expect, it, afterEach } from 'vitest';
import { OneDriveClient, graphFolder, oneDriveId, splitOneDriveId, driveRecord } from '../src';
import { startFakeGraph, type FakeItem } from '../../web/test/fake-onedrive';

const items: FakeItem[] = [
  { id: 'MUSIC!1', name: 'Music', parent: 'root', folder: true },
  { id: 'DOCS!2', name: 'Documents', parent: 'root', folder: true },
  { id: 'ALB!3', name: 'Live', parent: 'MUSIC!1', folder: true },
  { id: 'S!4', name: '01 Opening.mp3', parent: 'ALB!3', mimeType: 'audio/mpeg', size: 100, modified: '2026-01-01T00:00:00Z' },
  { id: 'S!5', name: '02 Encore.flac', parent: 'ALB!3', mimeType: 'application/octet-stream', size: 200 },
  { id: 'IMG!6', name: 'cover.jpg', parent: 'ALB!3', mimeType: 'image/jpeg' },
  { id: 'S!7', name: 'Single.m4a', parent: 'MUSIC!1', mimeType: 'audio/mp4', size: 300 },
  { id: 'LNK!8', name: 'Band shared', parent: 'MUSIC!1', remote: { id: 'B!1', drive: 'b!other', name: 'Band shared' } },
  { id: 'B!1', name: 'Band shared', parent: 'none', drive: 'b!other', folder: true, shared: true },
  { id: 'B!2', name: 'Demo.ogg', parent: 'B!1', drive: 'b!other', mimeType: 'audio/ogg', size: 50 },
];

describe('OneDrive client', () => {
  let fake: Awaited<ReturnType<typeof startFakeGraph>> | null = null;
  afterEach(async () => { await fake?.close(); fake = null; });

  it('joins and splits drive + item ids', () => {
    expect(oneDriveId('b!x-Y_z', 'ABC!12')).toBe('b!x-Y_z~ABC!12');
    expect(splitOneDriveId('b!x-Y_z~ABC!12')).toEqual({ driveId: 'b!x-Y_z', itemId: 'ABC!12' });
    expect(splitOneDriveId('no-tilde')).toBeNull();
    expect(splitOneDriveId('a~b/c')).toBeNull();
  });

  it('treats shortcuts to shared folders as folders in the other drive', () => {
    expect(graphFolder({ id: 'L', name: 'x', remoteItem: { id: 'R', name: 'Shared', folder: {}, parentReference: { driveId: 'd2' } } })).toEqual({ id: 'd2~R', name: 'Shared' });
    expect(graphFolder({ id: 'F', name: 'Mine', folder: {}, parentReference: { driveId: 'd1' } })).toEqual({ id: 'd1~F', name: 'Mine' });
    expect(graphFolder({ id: 'f', name: 'a.mp3', file: { mimeType: 'audio/mpeg' }, parentReference: { driveId: 'd1' } })).toBeNull();
  });

  it('lists folders (My files, inside a folder, shared with me) across pages', async () => {
    fake = await startFakeGraph(items, { pageSize: 2 });
    const c = new OneDriveClient({ token: async () => fake!.state.token, baseUrl: fake.url });
    expect(await c.folders('root')).toEqual([{ id: 'me1~DOCS!2', name: 'Documents' }, { id: 'me1~MUSIC!1', name: 'Music' }]);
    expect(await c.folders('me1~MUSIC!1')).toEqual([{ id: 'b!other~B!1', name: 'Band shared' }, { id: 'me1~ALB!3', name: 'Live' }]);
    expect(await c.folders('shared')).toEqual([{ id: 'b!other~B!1', name: 'Band shared' }]);
    expect(await c.account()).toBe('Sam Tester');
  });

  it('walks folders once each, keeps only audio, follows shortcuts', async () => {
    fake = await startFakeGraph(items, { pageSize: 2 });
    const c = new OneDriveClient({ token: async () => fake!.state.token, baseUrl: fake.url });
    const got = [];
    for await (const f of c.walk({ id: 'me1~MUSIC!1', name: 'Music' })) got.push(f);
    expect(got.map((f) => [f.id, f.folder])).toEqual([
      ['me1~S!7', 'Music'], ['me1~S!4', 'Music/Live'], ['me1~S!5', 'Music/Live'], ['b!other~B!2', 'Music/Band shared'],
    ]);
    const rec = driveRecord(got[1], { title: 'Opening', artist: 'The Band', hasCover: true }, 'onedrive');
    expect(rec).toMatchObject({ providerId: 'onedrive', sourceId: 'me1~S!4', title: 'Opening', album: 'Live', artworkRef: 'me1~S!4' });
    expect(got[2].size).toBe('200');
  });

  it('says plainly when the sign-in expired or a folder is gone', async () => {
    fake = await startFakeGraph(items);
    const bad = new OneDriveClient({ token: async () => 'old', baseUrl: fake.url });
    await expect(bad.folders('root')).rejects.toThrow(/sign-in expired/);
    const c = new OneDriveClient({ token: async () => fake!.state.token, baseUrl: fake.url });
    await expect(c.folders('me1~GONE')).rejects.toThrow(/no longer exists/);
  });
});

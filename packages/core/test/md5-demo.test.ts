import { describe, it, expect } from 'vitest';
import crypto from 'node:crypto';
import { md5, randomSalt, synthesizeWav, DEMO_CATALOG, demoCoverSvg } from '../src';

const nodeMd5 = (s: string) => crypto.createHash('md5').update(s, 'utf8').digest('hex');

describe('md5', () => {
  it('matches node:crypto for known vectors and edge lengths', () => {
    expect(md5('')).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(md5('abc')).toBe('900150983cd24fb0d6963f7d28e17f72');
    for (const n of [1, 55, 56, 57, 63, 64, 65, 119, 120, 1000]) {
      const s = 'x'.repeat(n);
      expect(md5(s)).toBe(nodeMd5(s));
    }
  });
  it('hashes UTF-8 correctly', () => {
    for (const s of ['pässwörd', 'Beyoncé✓', '日本語のパスワード', '🎵🎶']) expect(md5(s)).toBe(nodeMd5(s));
  });
  it('matches node:crypto on random input', () => {
    for (let i = 0; i < 200; i++) {
      const s = crypto.randomBytes(i).toString('base64') + String.fromCharCode(0x100 + i);
      expect(md5(s)).toBe(nodeMd5(s));
    }
  });
  it('makes random hex salts', () => {
    expect(randomSalt()).toMatch(/^[0-9a-f]{16}$/);
    expect(randomSalt()).not.toBe(randomSalt());
  });
});

describe('demo catalog', () => {
  // Golden hashes recorded from the original server implementation: the audio must not change.
  it.each([
    ['demo-1-1', 'bc083c62e4ab5e7375f1584babb8df28235aa5563ebb2e582284883c1a1341f3'],
    ['demo-2-3', '6ca1ec04df4bda473c90d7239bf8c88ba850dabd3dbf6ef9b0ebd0087788c3de'],
    ['demo-3-2', '5f29b822a40da26c7a212a05b234d82cef365082b1dc3d2930d1a4a74112e325'],
  ])('synthesizes byte-identical WAV for %s', (id, hash) => {
    expect(crypto.createHash('sha256').update(synthesizeWav(id, 2)).digest('hex')).toBe(hash);
  });
  it('has unique ids and escapes cover text', () => {
    expect(new Set(DEMO_CATALOG.map((d) => d.sourceId)).size).toBe(DEMO_CATALOG.length);
    expect(demoCoverSvg('<b>', 'a&b', 's')).toContain('&lt;b&gt;');
  });
});

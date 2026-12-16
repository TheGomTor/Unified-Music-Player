import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Track } from '@ump/core';
import { NostrKey, npubOf, nostrPublicKey, signNostrEvent, verifyNostrEvent, nostrEventId, cleanLoginTemplate, TIDAL_LOGIN_KIND, NOSTR_SECRET_KEY } from '../src/tidal/nostr';

function memorySecrets() {
  const m = new Map<string, string>();
  return { m, store: { async get(k: string) { return m.get(k) ?? null; }, async set(k: string, v: string) { m.set(k, v); }, async remove(k: string) { m.delete(k); } } };
}

describe('Nostr key for TIDAL', () => {
  it('writes public keys as npub (NIP-19 example)', () => {
    expect(npubOf('3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d'))
      .toBe('npub180cvv07tjdrrgpa0j7j7tmnyl2yr6yr7l8j4s3evf6u64th6gkwsyjh6w6');
  });

  it('signs events that verify, with the NIP-01 id', () => {
    const sk = '0000000000000000000000000000000000000000000000000000000000000003';
    expect(nostrPublicKey(sk)).toBe('f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9'); // BIP-340 vector 0
    const e = signNostrEvent(sk, { kind: TIDAL_LOGIN_KIND, created_at: 1700000000, tags: [], content: 'challenge' });
    expect(e.id).toBe(nostrEventId(e.pubkey, e));
    expect(verifyNostrEvent(e)).toBe(true);
    expect(verifyNostrEvent({ ...e, content: 'other' })).toBe(false);
  });

  it('only signs TIDAL\'s sign-in event', () => {
    const now = 1700000000;
    expect(cleanLoginTemplate({ kind: 1, created_at: now, tags: [], content: 'x' }, now)).toBeNull();
    expect(cleanLoginTemplate({ kind: TIDAL_LOGIN_KIND, created_at: now - 3600, tags: [], content: 'x' }, now)).toBeNull();
    expect(cleanLoginTemplate({ kind: TIDAL_LOGIN_KIND, created_at: now, tags: [['p', 'x']], content: 'x' }, now)).toBeNull();
    expect(cleanLoginTemplate({ kind: TIDAL_LOGIN_KIND, created_at: now, tags: [], content: 'x', pubkey: 'evil' }, now))
      .toEqual({ kind: TIDAL_LOGIN_KIND, created_at: now, tags: [], content: 'x' });
  });

  it('makes the key once and keeps it in the secret store', async () => {
    const { m, store } = memorySecrets();
    const k = new NostrKey(store);
    const a = await k.publicKey();
    expect(a.npub).toMatch(/^npub1/);
    expect(m.get(NOSTR_SECRET_KEY)).toMatch(/^[0-9a-f]{64}$/);
    expect(await new NostrKey(store).publicKey()).toEqual(a);
    const signed = await k.signLogin({ kind: TIDAL_LOGIN_KIND, created_at: 1700000000, tags: [], content: 'c' }, 1700000000);
    expect(signed.pubkey).toBe(a.hex);
    await expect(k.signLogin({ kind: 1, created_at: 1700000000, tags: [], content: 'c' }, 1700000000)).rejects.toThrow();
  });
});

describe('TIDAL embed player', () => {
  const ORIGIN = 'https://embed.tidal.com';
  let listener: ((e: unknown) => void) | null;
  let posted: unknown[];
  let frameWin: { postMessage: (m: unknown, o: string) => void };
  let frame: { src: string; contentWindow: typeof frameWin; style: Record<string, string> };
  let standby: { src: string; contentWindow: typeof frameWin; style: Record<string, string> } | null;
  let standbyWin: typeof frameWin;
  let standbyPosted: unknown[];

  beforeEach(() => {
    listener = null; posted = []; standbyPosted = []; standby = null;
    frameWin = { postMessage: (m) => posted.push(m) };
    standbyWin = { postMessage: (m) => standbyPosted.push(m) };
    let frames = 0;
    const el = () => ({ className: '', style: {} as Record<string, string>, classList: { toggle() {} }, appendChild() {}, remove() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }) });
    vi.stubGlobal('window', { addEventListener: (_: string, l: (e: unknown) => void) => { listener = l; }, removeEventListener() {} });
    vi.stubGlobal('document', {
      createElement: (tag: string) => tag !== 'iframe' ? el()
        : frames++ % 2 === 0 ? (frame = { src: '', contentWindow: frameWin, style: {} }) : (standby = { src: '', contentWindow: standbyWin, style: {} }),
      body: { appendChild() {} },
    });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.stubGlobal('localStorage', { getItem: () => null, setItem() {} });
  });

  const song: Track = { id: 'tidal:5', providerId: 'tidal', sourceId: '5', kind: 'streaming', title: 'S', artist: 'A', album: '', durationSec: 200, hasArtwork: false };

  async function setup() {
    const { TidalEmbedPlayer } = await import('../src/tidal/embedPlayer');
    const { store } = memorySecrets();
    const p = new TidalEmbedPlayer(new NostrKey(store), () => true);
    const states: unknown[] = []; let ended = 0; const errors: string[] = []; const notices: string[] = [];
    p.onNotice = (m) => notices.push(m);
    p.load(song, { autoplay: true }, { state: (s) => states.push(s), ended: () => { ended++; }, error: (m) => errors.push(m) });
    const msg = (data: unknown, origin = ORIGIN, source: unknown = frameWin) => listener!({ origin, source, data });
    return { p, states, errors, notices, msg, ended: () => ended };
  }

  it('loads the song, presses play once the embed is ready, and follows its reports', async () => {
    const { states, msg, ended } = await setup();
    expect(frame.src).toBe(`${ORIGIN}/tracks/5?disableAnalytics=true`);
    msg({ ump: 'tidal-embed', type: 'ready' });
    expect(posted).toContainEqual({ ump: 'tidal-embed-cmd', cmd: 'play' });
    msg({ ump: 'tidal-embed', type: 'media', event: 'playing', currentTime: 12, duration: 200, paused: false, signedIn: true });
    expect(states.at(-1)).toEqual({ status: 'playing', currentTime: 12, duration: 200 });
    msg({ ump: 'tidal-embed', type: 'media', event: 'ended', currentTime: 200, duration: 200, paused: true });
    expect(ended()).toBe(1);
  });

  it('fails a song that never starts after 30 s, with the reason, so the queue moves on', async () => {
    vi.useFakeTimers();
    try {
      const silent = await setup();
      vi.advanceTimersByTime(30000);
      expect(silent.errors[0]).toMatch(/didn't connect/);
      const stuck = await setup();
      stuck.msg({ ump: 'tidal-embed', type: 'stage', step: 'no-play-button' });
      vi.advanceTimersByTime(30000);
      expect(stuck.errors[0]).toMatch(/no play button/);
      const fine = await setup();
      fine.msg({ ump: 'tidal-embed', type: 'media', event: 'playing', currentTime: 1, duration: 200, paused: false });
      vi.advanceTimersByTime(30000);
      expect(fine.errors).toEqual([]);
    } finally { vi.useRealTimers(); }
  });

  it('ignores messages from anywhere else', async () => {
    const { states, msg } = await setup();
    const before = states.length;
    msg({ ump: 'tidal-embed', type: 'media', event: 'playing', currentTime: 5, duration: 200, paused: false }, 'https://evil.example');
    msg({ ump: 'tidal-embed', type: 'media', event: 'playing', currentTime: 5, duration: 200, paused: false }, ORIGIN, {});
    expect(states.length).toBe(before);
  });

  it('says when TIDAL plays a preview, and an early end is an error', async () => {
    const { errors, notices, msg } = await setup();
    msg({ ump: 'tidal-embed', type: 'media', event: 'ended', currentTime: 0, duration: 30, paused: true });
    expect(notices[0]).toMatch(/30-second preview/);
    expect(errors[0]).toMatch(/stopped before/);
  });

  it('answers the embed\'s Nostr sign-in, and nothing else', async () => {
    const { msg } = await setup();
    msg({ ump: 'tidal-embed', type: 'nostr', id: 1, method: 'getPublicKey' });
    msg({ ump: 'tidal-embed', type: 'nostr', id: 2, method: 'signEvent', params: { kind: TIDAL_LOGIN_KIND, created_at: Math.floor(Date.now() / 1000), tags: [], content: 'ch' } });
    msg({ ump: 'tidal-embed', type: 'nostr', id: 3, method: 'signEvent', params: { kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [], content: 'note' } });
    await new Promise((r) => setTimeout(r, 50));
    const replies = posted.filter((m) => (m as { ump: string }).ump === 'tidal-embed-reply') as { id: number; result?: unknown; error?: string }[];
    const byId = Object.fromEntries(replies.map((r) => [r.id, r]));
    expect(byId[1].result).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyNostrEvent(byId[2].result as never)).toBe(true);
    expect(byId[3].error).toMatch(/Only TIDAL/);
  });

  it('loads the next TIDAL song ahead in a second, unseen player and swaps to it', async () => {
    const { p, msg } = await setup();
    const first = frame;
    const next: Track = { ...song, id: 'tidal:6', sourceId: '6' };
    p.prepare(next);
    expect(standby!.src).toBe(`${ORIGIN}/tracks/6?disableAnalytics=true`);
    expect(standby!.style.cssText).toMatch(/opacity:0/);
    // It signs in on its own and says when it's ready; its media reports don't reach the queue.
    msg({ ump: 'tidal-embed', type: 'nostr', id: 9, method: 'getPublicKey' }, ORIGIN, standbyWin);
    msg({ ump: 'tidal-embed', type: 'ready' }, ORIGIN, standbyWin);
    await new Promise((r) => setTimeout(r, 30));
    expect(standbyPosted.some((m) => (m as { id?: number }).id === 9)).toBe(true);
    const states: unknown[] = [];
    p.load(next, { autoplay: true }, { state: (s) => states.push(s), ended() {}, error() {} });
    // Swapped: no new page load, play sent straight to the ready player, the old one emptied.
    expect(standbyPosted).toContainEqual({ ump: 'tidal-embed-cmd', cmd: 'play' });
    expect(first.src).toBe('about:blank');
    msg({ ump: 'tidal-embed', type: 'media', event: 'playing', currentTime: 2, duration: 200, paused: false }, ORIGIN, standbyWin);
    expect(states.at(-1)).toEqual({ status: 'playing', currentTime: 2, duration: 200 });
  });
});

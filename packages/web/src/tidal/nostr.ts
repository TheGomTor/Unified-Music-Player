import { schnorr } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { bech32 } from '@scure/base';
import type { SecretStore } from '../backend/device';

/**
 * The Nostr key TIDAL's embed player signs in with (Tunebridge 2). TIDAL gives full-length playback in its embed
 * to subscribers who added a Nostr public key to their account (account.tidal.com › Profile) and sign TIDAL's
 * sign-in challenge with it. Tunebridge makes the key once and keeps the secret half in the Keystore; it only ever
 * signs TIDAL's sign-in event (kind 9467), nothing else.
 */
export const NOSTR_SECRET_KEY = 'tidal.nostrKey';
export const TIDAL_LOGIN_KIND = 9467;

export interface NostrEventTemplate { kind: number; created_at: number; tags: string[][]; content: string }
export interface SignedNostrEvent extends NostrEventTemplate { id: string; pubkey: string; sig: string }

/** NIP-01 event id: sha256 of [0, pubkey, created_at, kind, tags, content] as JSON. */
export function nostrEventId(pubkey: string, e: NostrEventTemplate): string {
  return bytesToHex(sha256(utf8ToBytes(JSON.stringify([0, pubkey, e.created_at, e.kind, e.tags, e.content]))));
}

export function nostrPublicKey(secretHex: string): string {
  return bytesToHex(schnorr.getPublicKey(hexToBytes(secretHex)));
}

/** The public key as people paste it (NIP-19 "npub1…"). */
export function npubOf(pubkeyHex: string): string {
  return bech32.encode('npub', bech32.toWords(hexToBytes(pubkeyHex)), 1000);
}

export function signNostrEvent(secretHex: string, e: NostrEventTemplate): SignedNostrEvent {
  const pubkey = nostrPublicKey(secretHex);
  const ev = { kind: e.kind, created_at: e.created_at, tags: e.tags ?? [], content: e.content ?? '' };
  const id = nostrEventId(pubkey, ev);
  const sig = bytesToHex(schnorr.sign(hexToBytes(id), hexToBytes(secretHex)));
  return { ...ev, id, pubkey, sig };
}

export function verifyNostrEvent(e: SignedNostrEvent): boolean {
  try {
    return nostrEventId(e.pubkey, e) === e.id && schnorr.verify(hexToBytes(e.sig), hexToBytes(e.id), hexToBytes(e.pubkey));
  } catch { return false; }
}

/** Checks a template sent from TIDAL's embed: only its sign-in event is signed, with sane fields. */
export function cleanLoginTemplate(x: unknown, nowSec: number): NostrEventTemplate | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  if (o.kind !== TIDAL_LOGIN_KIND) return null;
  if (typeof o.content !== 'string' || o.content.length > 1000) return null;
  const created = typeof o.created_at === 'number' ? Math.floor(o.created_at) : NaN;
  if (!Number.isFinite(created) || Math.abs(created - nowSec) > 600) return null;
  const tags = Array.isArray(o.tags) && o.tags.length === 0 ? [] : null;
  if (!tags) return null;
  return { kind: TIDAL_LOGIN_KIND, created_at: created, tags, content: o.content };
}

/** The key, made on first use, kept in the Keystore. */
export class NostrKey {
  constructor(private secrets: SecretStore, private random: () => Uint8Array = () => schnorr.utils.randomSecretKey()) {}

  private async secret(): Promise<string> {
    const have = await this.secrets.get(NOSTR_SECRET_KEY);
    if (have && /^[0-9a-f]{64}$/.test(have)) return have;
    const fresh = bytesToHex(this.random());
    await this.secrets.set(NOSTR_SECRET_KEY, fresh);
    return fresh;
  }

  async publicKey(): Promise<{ hex: string; npub: string }> {
    const hex = nostrPublicKey(await this.secret());
    return { hex, npub: npubOf(hex) };
  }

  /** Signs TIDAL's sign-in event; anything else is refused. */
  async signLogin(template: unknown, nowSec = Math.floor(Date.now() / 1000)): Promise<SignedNostrEvent> {
    const t = cleanLoginTemplate(template, nowSec);
    if (!t) throw new Error('Only TIDAL\'s sign-in can be signed');
    return signNostrEvent(await this.secret(), t);
  }
}

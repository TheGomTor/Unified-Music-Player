import type { SoundSettings } from '@ump/core';
import type { AudioEffectsNative } from '../backend/native';
import type { ExternalEffects } from './engine';
import { logWarn } from '../log/errorLog';

/**
 * The engine's hook to the phone's equalizer (Android audio effects) for Spotify and YouTube songs, whose
 * sound never passes through our Web Audio graph. What the phone allows is probed once at start-up.
 */
export class NativeExternalEffects implements ExternalEffects {
  private can = { session: false, global: false };
  private target: string | null = null;
  private eqKey = '';

  constructor(private native: AudioEffectsNative, onReady?: () => void) {
    native.probe().then((c) => { this.can = c; onReady?.(); }).catch(() => {});
  }

  supports(target: string): boolean {
    if (target === 'spotify') return this.can.session;
    if (target === 'youtube') return this.can.global;
    return false;
  }

  setTarget(target: string | null): void {
    if (target === this.target) return;
    this.target = target;
    this.native.setTarget({ target }).then((r) => this.check(r), () => {});
  }

  setEq(s: SoundSettings): void {
    const o = { enabled: s.eq.enabled, preampDb: s.eq.preampDb, gains: s.eq.gains };
    const key = JSON.stringify(o);
    if (key === this.eqKey) return; // other sound settings changed
    this.eqKey = key;
    this.native.setEq(o).then((r) => this.check(r), () => {});
  }

  /** The phone refused the equalizer for what's playing: note it in the error log. */
  private check(r: unknown) {
    const st = r as { target?: string | null; attached?: boolean; error?: string | null } | null;
    if (st?.target && !st.attached && st.error) logWarn('eq', `The phone's equalizer couldn't reach ${st.target}: ${st.error}`);
  }
}

import { describe, expect, it, vi } from 'vitest';
import { installInAppLinks, isExternalLink } from '../src/ui/inAppLinks';

describe('links open inside Tunebridge', () => {
  it('knows which links go to other sites', () => {
    const here = 'https://localhost/#/guide/lastfm';
    expect(isExternalLink('https://www.last.fm/api', here)).toBe(true);
    expect(isExternalLink('#/stats', here)).toBe(false);
    expect(isExternalLink('mailto:x@y.z', here)).toBe(false);
    expect(isExternalLink('https://localhost/_ump_media_/1', here)).toBe(false);
  });

  function fakeDoc() {
    let handler: ((e: MouseEvent) => void) | null = null;
    const doc = {
      location: { href: 'https://localhost/#/guide/lastfm' },
      addEventListener: (_: string, h: (e: MouseEvent) => void) => { handler = h; },
      removeEventListener: () => { handler = null; },
    } as unknown as Document;
    const click = (href: string, attrs: string[] = []) => {
      const a = { href: new URL(href, 'https://localhost/').href, hasAttribute: (n: string) => attrs.includes(n) };
      const e = { defaultPrevented: false, button: 0, target: { closest: () => a },
        preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} };
      handler?.(e as unknown as MouseEvent);
      return e.defaultPrevented;
    };
    return { doc, click, active: () => handler !== null };
  }

  it('opens other sites in the in-app page and leaves app links alone', () => {
    const open = vi.fn().mockResolvedValue(undefined);
    const f = fakeDoc();
    const stop = installInAppLinks({ open, close: vi.fn() }, f.doc);
    expect(f.click('https://www.last.fm/api')).toBe(true);
    expect(open).toHaveBeenCalledWith({ url: 'https://www.last.fm/api' });
    expect(f.click('#/stats')).toBe(false);
    expect(f.click('https://example.com/', ['data-external-browser'])).toBe(false);
    expect(open).toHaveBeenCalledTimes(1);
    stop();
    expect(f.active()).toBe(false);
  });

  it('does nothing outside the app', () => {
    const f = fakeDoc();
    installInAppLinks(null, f.doc);
    expect(f.active()).toBe(false);
  });
});

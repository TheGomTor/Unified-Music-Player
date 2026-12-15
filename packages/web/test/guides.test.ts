import { describe, expect, it } from 'vitest';
import { SPOTIFY_REDIRECT_URI, TIDAL_REDIRECT_URI, TIDAL_SCOPES } from '@ump/core';
import { GUIDES } from '../src/guides/guides';
import { parseMarkdown } from '../src/ui/Markdown';
import { ANDROID_CERT_SHA1, ANDROID_PACKAGE } from '../src/backend';

const colons = (hex: string) => hex.match(/../g)!.join(':');

describe('setup guides', () => {
  it('give the same values the app uses', () => {
    for (const g of [GUIDES.youtube, GUIDES.spotify, GUIDES.drive]) {
      expect(g).toContain(`\`${ANDROID_PACKAGE}\``);
      expect(g).toContain(`\`${colons(ANDROID_CERT_SHA1)}\``);
    }
    expect(GUIDES.spotify).toContain(`\`${SPOTIFY_REDIRECT_URI}\``);
    expect(GUIDES.tidal).toContain(`\`${TIDAL_REDIRECT_URI}\``);
    for (const s of TIDAL_SCOPES) expect(GUIDES.tidal).toContain(`\`${s}\``);
  });

  it('parse into a title, sections and numbered steps', () => {
    for (const g of [GUIDES.youtube, GUIDES.spotify, GUIDES.tidal, GUIDES.lastfm, GUIDES.auto, GUIDES.drive]) {
      const b = parseMarkdown(g);
      expect(b[0]).toMatchObject({ t: 'h', level: 1 });
      expect(b.filter((x) => x.t === 'h' && x.level === 2).length).toBeGreaterThanOrEqual(2);
      expect(b.some((x) => x.t === 'ol' && x.items.length >= 3)).toBe(true);
    }
  });

  it('keeps numbering, sub-bullets and wrapped lines of a step together', () => {
    const b = parseMarkdown('8. Fill in:\n   - Name: `a`\n   - Key: `b`\n9. Next step that\n   wraps.\n\n> A note\n> on two lines');
    expect(b[0]).toEqual({ t: 'ol', start: 8, items: [{ text: 'Fill in:', subs: ['Name: `a`', 'Key: `b`'] }, { text: 'Next step that wraps.', subs: [] }] });
    expect(b[1]).toEqual({ t: 'quote', text: 'A note on two lines' });
  });
});

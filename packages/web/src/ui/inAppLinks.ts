import { nativeInAppBrowser } from '../backend/native';
import { logWarn } from '../log/errorLog';

/** A link to a web page on another site (not one of the app's own pages or hash routes). */
export function isExternalLink(href: string, here: string): boolean {
  try {
    const u = new URL(href, here);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    return u.origin !== new URL(here).origin;
  } catch { return false; }
}

/**
 * On the phone, links in the app (guides, artist pages, set-up steps) open in a page over Tunebridge instead of the
 * phone's browser: leaving the app could stop the music. Sign-in pages keep using the real browser (they call their
 * own open functions, not links).
 */
export function installInAppLinks(browser = nativeInAppBrowser, doc: Document = document): () => void {
  if (!browser) return () => {};
  const onClick = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0) return;
    const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!a || a.hasAttribute('data-external-browser')) return;
    if (!isExternalLink(a.href, doc.location.href)) return;
    e.preventDefault();
    e.stopPropagation();
    const url = a.href;
    browser.open({ url }).catch((err: unknown) => {
      logWarn('links', `Couldn't open the page inside Tunebridge: ${err instanceof Error ? err.message : String(err)}`);
      window.open(url, '_blank', 'noopener');
    });
  };
  doc.addEventListener('click', onClick, true);
  return () => doc.removeEventListener('click', onClick, true);
}

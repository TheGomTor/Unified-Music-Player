import { useEffect } from 'react';
import { setFoldOpen } from '../components/Fold';
import { href } from './router';

/** Settings scrolls to this card (its Fold id) once it opens (set by the streaming list and by error buttons). */
let pendingSettingsCard: string | null = null;
export function setPendingSettingsCard(id: string) { pendingSettingsCard = id; }

function scrollToCard(id: string) {
  setFoldOpen(id, true);
  // The card may still be loading its status: try for a moment.
  let tries = 0;
  const go = () => {
    const el = document.getElementById(id);
    // A card inside a closed group (Settings › Advanced): open the group first, then scroll once it shows.
    const group = el?.parentElement?.closest<HTMLElement>('[data-fold-group]')?.dataset.foldGroup;
    if (el && group && el.offsetParent === null) { setFoldOpen(group, true); requestAnimationFrame(() => el.scrollIntoView({ block: 'start', behavior: 'smooth' })); }
    else if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
    else if (++tries < 20) setTimeout(go, 100);
  };
  requestAnimationFrame(go);
}

/** Open Settings at a card, by its Fold id (e.g. "jellyfin", "service-spotify"). */
export function openSettingsCard(id: string) {
  if (location.hash === href.settings()) { scrollToCard(id); return; }
  pendingSettingsCard = id;
  location.hash = href.settings();
}

export function useScrollToPendingService() {
  useEffect(() => {
    const id = pendingSettingsCard;
    pendingSettingsCard = null;
    if (id) scrollToCard(id);
  }, []);
}

import { useEffect, useState, type ReactNode } from 'react';
import { Icon } from '../ui/icons';
import { ErrorNotice } from './ErrorNotice';

/**
 * One streaming service's results on Search, folded to a single line ("Audius · 20 songs · 8 playlists") until tapped.
 * A service that found nothing shows nothing; one whose search failed shows its line with the reason inside.
 * Closed again for every new search.
 */
export function ResultFold({ name, query, error, counts, onAll, children }: {
  name: string;
  query: string;
  error?: string | null;
  /** [how many, word] for each kind found, e.g. [[20, 'song'], [8, 'playlist']]. */
  counts: Array<[number, string]>;
  onAll?: () => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [query]);
  const found = counts.filter(([n]) => n > 0);
  if (!error && !found.length) return null;
  const status = error ? "Couldn't search" : found.map(([n, w]) => `${n} ${n === 1 ? w : `${w}s`}`).join(' · ');
  return (
    <section className={`stream-results result-fold${open ? ' open' : ''}`} aria-label={`${name} results`}>
      <div className="result-fold-head">
        <button type="button" className="result-fold-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="fold-title"><h2>{name}</h2><span className="fold-status">{status}</span></span>
        </button>
        {open && onAll && <button type="button" className="see-all" onClick={onAll}>See all</button>}
        <button type="button" className="fold-chev-btn" aria-hidden="true" tabIndex={-1} onClick={() => setOpen(!open)}>
          <Icon name="chevronDown" size={20} className="fold-chev" />
        </button>
      </div>
      {open && <div className="result-fold-body">{error ? <ErrorNotice message={error} /> : children}</div>}
    </section>
  );
}

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { UpdateOffer } from '@ump/core';
import { installUpdate, skipVersion, useUpdateState } from './updates';
import { useBackLayer } from '../ui/layers';
import { Markdown } from '../ui/Markdown';
import { Logo } from '../ui/Logo';

/**
 * The update popup: opened by the daily check when a version newer than this one (and not skipped) is out. Shows the
 * version and What's new, then Cancel (skip this version: only a newer one asks again; About Tunebridge › Check for
 * updates still offers it) or Update (download with progress, then Android's installer).
 */
export function UpdatePrompt({ offer, onClose }: { offer: UpdateOffer | null; onClose: () => void }) {
  const st = useUpdateState();
  const [started, setStarted] = useState(false);
  useEffect(() => { setStarted(false); }, [offer?.build]);
  const cancel = () => { if (offer && !started) skipVersion(offer.build); onClose(); };
  useBackLayer(!!offer, cancel);
  // Android's installer took over: nothing more to show here.
  useEffect(() => { if (started && st.kind === 'installing') onClose(); }, [started, st.kind, onClose]);
  if (!offer) return null;
  const busy = started && st.kind === 'downloading';
  const pct = st.kind === 'downloading' ? st.pct : null;
  const mb = offer.size > 0 ? ` · ${(offer.size / 1048576).toFixed(0)} MB` : '';
  return createPortal(
    <div className="update-pop-root" role="presentation">
      <div className="update-pop-backdrop" />
      <div className="update-pop" role="dialog" aria-modal="true" aria-labelledby="update-pop-title">
        <div className="update-pop-head">
          <Logo size={48} />
          <div>
            <h2 id="update-pop-title">Update available</h2>
            <div className="muted small">Tunebridge {offer.version}{mb}</div>
          </div>
        </div>
        {offer.notes && (
          <div className="update-pop-notes">
            <div className="strong small">What's new</div>
            <Markdown source={offer.notes.replace(/^##[^\n]*\n/, '')} options={{ link: () => null }} />
          </div>
        )}
        {started && st.kind === 'needsPermission' && <p className="small">Allow Tunebridge to install apps on the screen that opened, then come back and tap Update again.</p>}
        {started && st.kind === 'error' && <p className="small error-text">{st.message}</p>}
        {busy && (
          <div className="update-pop-progress" aria-live="polite">
            <div className="small muted">Downloading{pct != null ? ` ${pct}%` : '…'}</div>
            <div className="bar"><span style={{ width: `${pct ?? 8}%` }} /></div>
          </div>
        )}
        <div className="update-pop-actions">
          <button type="button" className="pill outline" disabled={busy} onClick={cancel}>Cancel</button>
          <button type="button" className="pill accent" disabled={busy} onClick={() => { setStarted(true); void installUpdate(offer); }}>{busy ? 'Updating…' : 'Update'}</button>
        </div>
        <p className="muted small update-pop-note">Cancel skips this version. You can still update from Settings › About Tunebridge.</p>
      </div>
    </div>,
    document.body,
  );
}

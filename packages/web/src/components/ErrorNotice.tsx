import { plainError, type ErrorFix } from '@ump/core';
import { openSettingsCard } from '../ui/settingsCard';

/** Runs a fix: opens the Settings card, or calls the screen's own retry. */
export function runFix(fix: ErrorFix, onRetry?: () => void) {
  if (fix.kind === 'settings') openSettingsCard(fix.card);
  else onRetry?.();
}

/**
 * An error (or success) notice in plain words: technical messages ("answered HTTP 401", "Failed to fetch") are
 * explained by core `plainError`, with a button to fix it where there is one (Sign in again → its Settings card;
 * Try again → `onRetry`, shown only when the screen passes one). The exact message stays in the error log.
 */
export function ErrorNotice({ message, ok = false, onRetry }: { message: unknown; ok?: boolean; onRetry?: () => void }) {
  if (message == null || message === '' || message === false) return null;
  if (ok) return <div className="notice ok">{String(message)}</div>;
  const p = plainError(message);
  const fix = p.fix && (p.fix.kind === 'settings' || onRetry) ? p.fix : undefined;
  return (
    <div className="notice error" title={p.changed ? String(message instanceof Error ? message.message : message) : undefined}>
      {p.text}
      {fix && <> <button type="button" className="notice-fix" onClick={() => runFix(fix, onRetry)}>{fix.label}</button></>}
    </div>
  );
}

/**
 * The app's error log: playback failures, sync/sign-in/import errors, crashes and warnings, kept on the
 * device (localStorage) so they can be shared from Settings › Error log. Only the last MAX_ENTRIES are kept.
 * Messages are scrubbed of tokens, keys and e-mail addresses before they're stored.
 */
export type LogLevel = 'error' | 'warn' | 'info';
export interface LogEntry { at: string; level: LogLevel; area: string; message: string; detail?: string }

export const LOG_KEY = 'ump.errorLog.v1';
export const MAX_ENTRIES = 500;
const MAX_TEXT = 4000;

type Store = Pick<Storage, 'getItem' | 'setItem'>;
let store: Store | null = typeof localStorage !== 'undefined' ? localStorage : null;
let entries: LogEntry[] | null = null;
let now = () => new Date();
const listeners = new Set<() => void>();

/** @internal tests */
export function _setLogStore(s: Store | null, clock?: () => Date) { store = s; entries = null; if (clock) now = clock; }

function load(): LogEntry[] {
  if (entries) return entries;
  try { entries = JSON.parse(store?.getItem(LOG_KEY) ?? '[]'); } catch { entries = []; }
  if (!Array.isArray(entries)) entries = [];
  return entries;
}

function save() {
  entries = [...entries!]; // a new array, so the Settings list (useSyncExternalStore) sees the change
  try { store?.setItem(LOG_KEY, JSON.stringify(entries)); } catch { entries = entries!.slice(-Math.floor(MAX_ENTRIES / 2)); } // storage full
  listeners.forEach((cb) => cb());
}

/** Takes out what must never leave the phone: tokens, keys, passwords, auth codes and e-mail addresses. */
export function scrub(text: string): string {
  return text
    .replace(/\b(access_token|refresh_token|id_token|token|key|api_?key|password|p|s|t|u|code|code_verifier|client_secret|client_id|sig|signature|track_authorization|auth|session|jwt)=([^&\s"']+)/gi, '$1=…')
    // Query parameters and form fields whose name ends in "token"/"secret" (X-Plex-Token=…, listenToken=…).
    .replace(/\b([\w-]*(?:token|secret))=([^&\s"']+)/gi, '$1=…')
    // The same names written as JSON ("access_token":"…", 'password': '…'), also camelCase ("refreshToken", "clientSecret").
    .replace(/(["']?)\b(access_token|refresh_token|id_token|token|api_?key|apikey|password|code_verifier|client_secret|client_id|secret|session|session_?key|signature|track_authorization|[a-z]+(?:Token|Secret|Key|Password))\1(\s*:\s*)(["'])(?:\\.|(?!\4).)*\4/gi, '$1$2$1$3$4…$4')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/g, '$1 …')
    // Headers written out (X-Emby-Token: …, X-Plex-Token: …, Authorization: …).
    .replace(/\b(X-[\w-]*(?:Token|Key|Auth)|Authorization|Cookie|Set-Cookie)(\s*:\s*)[^\s,;]+/gi, '$1$2…')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}/g, 'AIza…')
    // Nostr private keys (nsec1…) and long hex secrets such as a raw key.
    .replace(/\bnsec1[02-9ac-hj-np-z]{20,}/gi, 'nsec1…')
    .replace(/\b[0-9a-f]{64}\b/gi, '…')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '…@…')
    .slice(0, MAX_TEXT);
}

const text = (v: unknown): string => {
  if (v instanceof Error) return v.message || v.name;
  if (typeof v === 'string') return v;
  try { return JSON.stringify(v); } catch { return String(v); }
};

function add(level: LogLevel, area: string, message: unknown, detail?: unknown) {
  const list = load();
  const msg = scrub(text(message));
  const det = detail === undefined || detail === null ? undefined : scrub(detail instanceof Error ? (detail.stack ?? detail.message) : text(detail));
  // The same message again within a few seconds (e.g. a retry loop): count it instead of filling the log.
  const last = list[list.length - 1];
  const at = now();
  if (last && last.level === level && last.area === area && last.message.replace(/ \(×\d+\)$/, '') === msg && at.getTime() - Date.parse(last.at) < 10_000) {
    const n = Number(/ \(×(\d+)\)$/.exec(last.message)?.[1] ?? 1) + 1;
    last.message = `${msg} (×${n})`;
    last.at = at.toISOString();
  } else {
    list.push({ at: at.toISOString(), level, area, message: msg, ...(det ? { detail: det } : {}) });
    if (list.length > MAX_ENTRIES) list.splice(0, list.length - MAX_ENTRIES);
  }
  save();
}

export const logError = (area: string, message: unknown, detail?: unknown) => add('error', area, message, detail);
export const logWarn = (area: string, message: unknown, detail?: unknown) => add('warn', area, message, detail);
/** Something worth knowing that isn't a problem (e.g. how long the library took to load). */
export const logInfo = (area: string, message: unknown, detail?: unknown) => add('info', area, message, detail);

export function getLog(): readonly LogEntry[] { return load(); }
export function clearLog() { entries = []; save(); }
export function subscribeLog(cb: () => void) { listeners.add(cb); return () => { listeners.delete(cb); }; }

/** The log as plain text, newest first, under a header (app version, phone). */
export function formatLog(header: string[]): string {
  const list = [...load()].reverse();
  const lines = [...header, `${list.length} entries (newest first)`, ''];
  for (const e of list) {
    lines.push(`${e.at}  ${e.level === 'error' ? 'ERROR' : e.level === 'warn' ? 'WARN ' : 'INFO '}  [${e.area}]  ${e.message}`);
    if (e.detail) lines.push(...e.detail.split('\n').map((l) => `    ${l}`));
  }
  return lines.join('\n');
}

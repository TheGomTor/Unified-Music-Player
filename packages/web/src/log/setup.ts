import { nativeDiagnostics, type DiagnosticsNative } from '../backend/native';
import { formatLog, logError } from './errorLog';

/** Errors no code caught (they'd otherwise vanish), plus the crash report from the last run on the phone. */
export function installErrorLogging(diag: DiagnosticsNative | null = nativeDiagnostics) {
  window.addEventListener('error', (e) => {
    if (!e.message && e.target && e.target !== window) return; // a failed <img>/<audio> load: handled where it's used
    if (/ResizeObserver loop/.test(e.message)) return; // harmless browser notice
    logError('app', e.message || 'Script error', e.error ?? (e.filename ? `${e.filename}:${e.lineno}:${e.colno}` : undefined));
  });
  window.addEventListener('unhandledrejection', (e) => {
    const r = e.reason as { name?: string } | undefined;
    if (r?.name === 'AbortError') return;
    logError('app', e.reason ?? 'Unhandled promise rejection', e.reason instanceof Error ? e.reason : undefined);
  });
  void diag?.takeCrash().then((c) => {
    if (!c.report) return;
    // The exception line is the first line of the stack trace, after the header.
    const lines = c.report.split('\n');
    const first = lines.find((l, i) => i > 2 && l.trim() && !l.startsWith('\t') && !l.startsWith('    ')) ?? 'App crashed';
    logError('crash', `App crashed${c.at ? ` at ${new Date(c.at).toISOString()}` : ''}: ${first}`, c.report);
  }).catch(() => {});
}

async function header(diag: DiagnosticsNative | null): Promise<string[]> {
  const info = await diag?.info().catch(() => null);
  return [
    'Tunebridge error log',
    info ? `App ${info.app} · Android ${info.android} · ${info.device}` : `Browser: ${navigator.userAgent}`,
    `Exported ${new Date().toISOString()}`,
  ];
}

export async function logText(diag: DiagnosticsNative | null = nativeDiagnostics) { return formatLog(await header(diag)); }

const fileName = () => `tunebridge-log-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.txt`;

/** Share the log as a .txt file: Android's share sheet, the browser's share, or a download. */
export async function shareLog(diag: DiagnosticsNative | null = nativeDiagnostics) {
  const text = await logText(diag);
  if (diag) return diag.shareText({ text, fileName: fileName(), title: 'Tunebridge error log' });
  const file = new File([text], fileName(), { type: 'text/plain' });
  if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: 'Tunebridge error log' }); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

export async function copyLog(diag: DiagnosticsNative | null = nativeDiagnostics) {
  await navigator.clipboard.writeText(await logText(diag));
}

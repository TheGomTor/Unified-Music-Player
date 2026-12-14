import { nativeDiagnostics, type DiagnosticsNative } from '../backend/native';

/**
 * Hand a text file to the user: Android's share sheet (save to Drive, e-mail, Files…), the browser's
 * share, or a download.
 */
export async function shareFile(o: { text: string; fileName: string; mimeType: string; title: string }, diag: DiagnosticsNative | null = nativeDiagnostics) {
  if (diag) return diag.shareText(o);
  const file = new File([o.text], o.fileName, { type: o.mimeType });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: o.title }); return; }
    catch (e) { if ((e as Error).name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

/** Let the user pick a file and read it as text (null if they cancel). */
export function pickTextFile(accept: string): Promise<{ text: string; name: string } | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.style.display = 'none';
    let done = false;
    const finish = (v: { text: string; name: string } | null) => { if (done) return; done = true; input.remove(); resolve(v); };
    input.addEventListener('change', () => {
      const f = input.files?.[0];
      if (!f) { finish(null); return; }
      f.text().then((text) => finish({ text, name: f.name }), () => finish(null));
    });
    input.addEventListener('cancel', () => finish(null));
    document.body.appendChild(input);
    input.click();
  });
}

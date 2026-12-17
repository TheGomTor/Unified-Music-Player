/**
 * Let the user pick a picture (gallery or files) and turn it into a cover: at most 1200 px on its longest side,
 * as JPEG, so a phone photo doesn't add megabytes to a music file. Null if they cancel or the file isn't a picture.
 */
export const COVER_MAX_PX = 1200;

export function coverSize(width: number, height: number, max = COVER_MAX_PX): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: 0, height: 0 };
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function pickCoverImage(): Promise<{ data: string; mime: string; width: number; height: number } | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.style.display = 'none';
    let done = false;
    const finish = (v: { data: string; mime: string; width: number; height: number } | null) => { if (done) return; done = true; input.remove(); resolve(v); };
    input.addEventListener('change', () => {
      const f = input.files?.[0];
      if (!f || !f.type.startsWith('image/')) { finish(null); return; }
      toCover(f).then(finish, () => finish(null));
    });
    input.addEventListener('cancel', () => finish(null));
    document.body.appendChild(input);
    input.click();
  });
}

async function toCover(file: Blob): Promise<{ data: string; mime: string; width: number; height: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((ok, fail) => { img.onload = () => ok(); img.onerror = () => fail(new Error('not a picture')); img.src = url; });
    const { width, height } = coverSize(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no canvas');
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, width, height); // transparent parts of a PNG become black, not random
    ctx.drawImage(img, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
    return { data: dataUrl.slice(dataUrl.indexOf(',') + 1), mime: 'image/jpeg', width, height };
  } finally {
    URL.revokeObjectURL(url);
  }
}

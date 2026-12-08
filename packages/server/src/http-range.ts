/** Parse a single-range `Range: bytes=...` header. Returns null for "serve whole", 'invalid' for 416. */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | null | 'invalid' {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null; // multi-range or other units: ignore and serve the full body (allowed by RFC 9110)
  const [, s, e] = m;
  if (s === '' && e === '') return 'invalid';
  let start: number, end: number;
  if (s === '') {
    const suffix = Number(e);
    if (suffix === 0) return 'invalid';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(s);
    end = e === '' ? size - 1 : Math.min(Number(e), size - 1);
  }
  if (start >= size || start > end) return 'invalid';
  return { start, end };
}

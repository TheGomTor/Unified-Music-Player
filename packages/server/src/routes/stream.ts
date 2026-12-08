import fs from 'node:fs';
import { Readable } from 'node:stream';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { StreamSource } from '../providers/types';
import { parseRange } from '../http-range';

/**
 * Serve any StreamSource with HTTP Range support, so the browser's <audio> element can
 * seek in local files, synthesized buffers and proxied remote streams alike.
 */
export async function sendStream(req: FastifyRequest, reply: FastifyReply, src: StreamSource) {
  reply.header('Cache-Control', 'no-store');
  if (src.type === 'file' || src.type === 'buffer') {
    const size = src.type === 'file' ? (await fs.promises.stat(src.path)).size : src.data.length;
    reply.header('Accept-Ranges', 'bytes').type(src.mimeType);
    const range = parseRange(req.headers.range, size);
    if (range === 'invalid') return reply.code(416).header('Content-Range', `bytes */${size}`).send();
    const { start, end } = range ?? { start: 0, end: size - 1 };
    if (range) reply.code(206).header('Content-Range', `bytes ${start}-${end}/${size}`);
    reply.header('Content-Length', end - start + 1);
    if (req.method === 'HEAD') return reply.send();
    if (size === 0) return reply.send(Buffer.alloc(0));
    return reply.send(src.type === 'file' ? fs.createReadStream(src.path, { start, end }) : src.data.subarray(start, end + 1));
  }

  // Remote: forward Range to upstream and relay status + relevant headers.
  const ac = new AbortController();
  req.raw.on('close', () => ac.abort());
  const headers: Record<string, string> = { ...(src.headers ?? {}) };
  if (req.headers.range) headers.range = req.headers.range;
  let upstream: Response;
  try {
    upstream = await fetch(src.url, { headers, signal: ac.signal, method: req.method === 'HEAD' ? 'HEAD' : 'GET' });
  } catch (e) {
    return reply.code(502).send({ error: `upstream stream failed: ${(e as Error).message}` });
  }
  const ct = upstream.headers.get('content-type') ?? '';
  // Subsonic reports errors as a JSON/XML body with HTTP 200.
  if (!upstream.ok || /json|xml/.test(ct)) {
    const body = await upstream.text().catch(() => '');
    return reply.code(upstream.ok ? 502 : upstream.status).send({ error: 'upstream refused stream', detail: body.slice(0, 300) });
  }
  reply.code(upstream.status).type(src.mimeType ?? (ct || 'application/octet-stream'));
  for (const h of ['content-length', 'content-range', 'accept-ranges']) {
    const v = upstream.headers.get(h);
    if (v) reply.header(h, v);
  }
  if (req.method === 'HEAD' || !upstream.body) return reply.send();
  return reply.send(Readable.fromWeb(upstream.body as any));
}

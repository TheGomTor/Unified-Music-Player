import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Config } from './config';

/**
 * Keeps other websites out of the API.
 *
 * DNS rebinding: a web page on a name the attacker controls can point that name at 127.0.0.1 and then talk to this
 * server as if it were the same site. The browser still sends the attacker's name in the Host header, so only
 * requests addressed to localhost, an IP address, HOST or ALLOWED_HOSTS are answered.
 *
 * Cross-site changes: a request that changes something (anything but GET/HEAD/OPTIONS) sent by a page on another
 * site (its Origin differs from Host, or the browser marks it cross-site) is refused.
 */
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/** The host name of a Host header ("localhost:4000" → "localhost", "[::1]:4000" → "::1"), lower-case. */
export function hostName(header: string): string {
  const h = header.trim().toLowerCase();
  if (h.startsWith('[')) return h.slice(1, h.indexOf(']') > 0 ? h.indexOf(']') : undefined);
  return h.replace(/:\d+$/, '');
}

export function hostAllowed(header: string | undefined, config: Pick<Config, 'host' | 'allowedHosts'>): boolean {
  if (header == null || header === '') return true; // not a browser (a browser always sends Host)
  const name = hostName(header);
  if (!name) return false;
  if (name === 'localhost' || name.endsWith('.localhost')) return true;
  if (IPV4.test(name) || name.includes(':')) return true; // an IP address can't be rebound
  if (name === config.host.toLowerCase()) return true;
  return (config.allowedHosts ?? []).includes(name);
}

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

export function crossSiteChange(req: Pick<FastifyRequest, 'method' | 'headers'>): boolean {
  if (SAFE.has(req.method.toUpperCase())) return false;
  const site = req.headers['sec-fetch-site'];
  if (site === 'cross-site') return true;
  const origin = req.headers.origin;
  if (!origin) return false;
  if (origin === 'null') return true;
  try {
    return new URL(origin).host.toLowerCase() !== String(req.headers.host ?? '').toLowerCase();
  } catch {
    return true;
  }
}

export function installRequestGuard(app: FastifyInstance, config: Pick<Config, 'host' | 'allowedHosts'>): void {
  app.addHook('onRequest', async (req, reply) => {
    if (!hostAllowed(req.headers.host, config)) {
      return reply.code(421).send({ error: 'This server only answers requests sent to localhost or its own address (set ALLOWED_HOSTS to add a name).' });
    }
    if (crossSiteChange(req)) return reply.code(403).send({ error: 'Changes from other websites are refused.' });
  });
}

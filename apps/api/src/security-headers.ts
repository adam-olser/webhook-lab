import type { FastifyInstance } from 'fastify';

/**
 * What the dashboard may do (ADR 15). Scripts, fonts and requests come only from this site; the page
 * cannot be framed, cannot change its base url, and forms post only to itself. `style-src` allows
 * inline styles because React sets `style` attributes; that is the only inline allowance, and there
 * is none for scripts. Self-hosted fonts are what make `font-src 'self'` possible.
 */
export const CSP = [
  "default-src 'self'",
  "connect-src 'self'",
  "img-src 'self' data: https://avatars.githubusercontent.com",
  "font-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const HEADERS = {
  'content-security-policy': CSP,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
} as const;

/** On every response (pages, assets, JSON, errors), never overriding a header a route set itself. */
export function registerSecurityHeaders(app: FastifyInstance): void {
  app.addHook('onSend', (_req, reply, payload, done) => {
    for (const [name, value] of Object.entries(HEADERS))
      if (!reply.hasHeader(name)) void reply.header(name, value);
    done(null, payload);
  });
}

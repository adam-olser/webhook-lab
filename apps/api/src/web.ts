import { sep } from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';

/** Serves the built dashboard: hashed assets immutable, everything else revalidated. */
export function registerWeb(app: FastifyInstance, root: string): void {
  // wildcard:false registers the files that exist, so unknown paths keep the JSON 404.
  void app.register(fastifyStatic, {
    root,
    wildcard: false,
    cacheControl: false,
    setHeaders: (reply, filePath) => {
      void reply.header(
        'cache-control',
        filePath.includes(`${sep}assets${sep}`)
          ? 'public, max-age=31536000, immutable'
          : 'no-cache',
      );
    },
  });
  // The docs are static pages built into /docs/<page>/index.html. Static serving answers the
  // addresses with a trailing slash; these answer the ones without, which are the ones linked.
  app.get('/docs', (_req, reply) => reply.sendFile('docs/index.html'));
  app.get<{ Params: { page: string } }>('/docs/:page', (req, reply) => {
    if (/^[a-z0-9-]+$/.test(req.params.page))
      return reply.sendFile(`docs/${req.params.page}/index.html`);
    reply.callNotFound();
    return reply;
  });
  // The dashboard's addresses (/events, /sources/..., /settings/access) are answered by the app
  // itself, so a refresh or a shared link works. Unknown ones show the app's own "not found".
  app.setNotFoundHandler((req, reply) =>
    isAppAddress(req.method, req.url, req.headers.accept)
      ? reply.code(200).sendFile('index.html')
      : reply.code(404).send({
          message: `Route ${req.method}:${req.url} not found`,
          error: 'Not Found',
          statusCode: 404,
        }),
  );
}

/** Not the app: the API, the demo receiver, assets and the docs have their own 404s. */
const OTHER = ['/api', '/hooks', '/assets', '/docs'];

/** A page load in a browser, outside everything above and not asking for a file. */
function isAppAddress(method: string, url: string, accept: string | undefined): boolean {
  if (method !== 'GET' && method !== 'HEAD') return false;
  const path = url.split('?')[0] ?? '';
  if (OTHER.some((p) => path === p || path.startsWith(`${p}/`))) return false;
  if (
    (
      path
        .split('/')
        .filter((s) => s !== '')
        .at(-1) ?? ''
    ).includes('.')
  )
    return false;
  return accept === undefined || accept.includes('text/html') || accept.includes('*/*');
}

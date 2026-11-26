/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    { name: 'no-cycles', severity: 'error', from: {}, to: { circular: true } },
    {
      name: 'domain-is-pure',
      severity: 'error',
      comment: 'core/**/domain imports only core/shared and the standard library',
      from: { path: '^packages/core/src/[^/]+/domain/' },
      to: {
        path: '^packages/core/src/',
        pathNot: ['^packages/core/src/shared/', '^packages/core/src/[^/]+/domain/'],
      },
    },
    {
      name: 'core-has-no-infrastructure',
      severity: 'error',
      from: { path: '^packages/core/' },
      to: { path: '(^packages/db/|node_modules/(fastify|bullmq|undici|drizzle-orm|pg)/)' },
    },
    {
      name: 'db-imports-core-only',
      severity: 'error',
      from: { path: '^packages/db/' },
      to: { path: '^apps/' },
    },
    {
      name: 'api-not-worker',
      severity: 'error',
      from: { path: '^apps/api/' },
      to: { path: '^apps/worker/' },
    },
    {
      name: 'worker-not-api',
      severity: 'error',
      from: { path: '^apps/worker/' },
      to: { path: '^apps/api/' },
    },
  ],
  options: {
    tsConfig: { fileName: 'tsconfig.json' },
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(dist/|\\.test\\.ts$)' },
  },
};

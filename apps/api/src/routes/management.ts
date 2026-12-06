import {
  AppError,
  encryptSecret,
  generateIngestKey,
  generateWebhookSecret,
  parseTargetUrl,
  type Config,
} from '@webhook-lab/core';
import {
  archiveEndpoint,
  archiveSource,
  createEndpoint,
  createSource,
  deleteSubscription,
  endpointSchema,
  getEndpoint,
  getSource,
  listEndpoints,
  listSources,
  putSubscription,
  rotateEndpointSecret,
  rotateSourceSecret,
  sourceSchema,
  subscriptionSchema,
  updateEndpoint,
  updateSource,
  hasRoom,
  withTx,
} from '@webhook-lab/db';
import type pg from 'pg';
import { z } from 'zod';
import { defineRoute, type Route } from '../route';
import { id, name, pageOf, pageQuery } from './common';

export interface ManagementDeps {
  readonly pool: pg.Pool;
  readonly encryptionKey: Buffer;
  readonly config: Pick<
    Config,
    'DELIVERY_MAX_ATTEMPTS' | 'ALLOW_PRIVATE_DESTINATIONS' | 'LIMIT_SOURCES' | 'LIMIT_ENDPOINTS'
  >;
}

export function managementRoutes(d: ManagementDeps): Route[] {
  const { pool } = d;
  const found = <T>(row: T | undefined): T => {
    if (row === undefined) throw new AppError('NOT_FOUND');
    return row;
  };
  const checkUrl = (url: string): string => {
    const r = parseTargetUrl(url, { allowPrivate: d.config.ALLOW_PRIVATE_DESTINATIONS });
    if (!r.ok) throw new AppError('TARGET_URL_REJECTED', { reason: r.reason });
    return r.url;
  };

  return [
    /* sources */
    defineRoute({
      method: 'POST',
      path: '/sources',
      summary: 'Create a source',
      status: 201,
      body: z.object({ name, signed: z.boolean().default(false) }),
      response: sourceSchema.extend({ verifySecret: z.string().optional() }),
      handler: async ({ body, userId }) => {
        const secret = body.signed ? generateWebhookSecret() : undefined;
        const row = await withTx(pool, async (tx) => {
          if (!(await hasRoom(tx, userId, 'sources', d.config.LIMIT_SOURCES)))
            throw new AppError('LIMIT_REACHED', { limit: 'sources', max: d.config.LIMIT_SOURCES });
          return createSource(tx, {
            userId,
            name: body.name,
            ingestKey: generateIngestKey(),
            verifySecretEncrypted: secret ? encryptSecret(secret, d.encryptionKey) : null,
          });
        });
        return { ...row, ...(secret ? { verifySecret: secret } : {}) }; // returned once
      },
    }),
    defineRoute({
      method: 'GET',
      path: '/sources',
      summary: 'List sources',
      query: pageQuery,
      response: pageOf(sourceSchema),
      handler: ({ query, userId }) => listSources(pool, userId, query.limit, query.cursor),
    }),
    defineRoute({
      method: 'GET',
      path: '/sources/:id',
      summary: 'Get a source',
      params: id,
      response: sourceSchema,
      handler: async ({ params, userId }) => found(await getSource(pool, userId, params.id)),
    }),
    defineRoute({
      method: 'PATCH',
      path: '/sources/:id',
      summary: 'Rename a source',
      params: id,
      body: z.object({ name: name.optional() }),
      response: sourceSchema,
      handler: async ({ params, body, userId }) =>
        found(await updateSource(pool, userId, params.id, body)),
    }),
    defineRoute({
      method: 'POST',
      path: '/sources/:id/rotate-secret',
      summary: 'Rotate the verification secret',
      params: id,
      response: sourceSchema.extend({ verifySecret: z.string() }),
      handler: async ({ params, userId }) => {
        const secret = generateWebhookSecret();
        const row = found(
          await rotateSourceSecret(pool, userId, params.id, encryptSecret(secret, d.encryptionKey)),
        );
        return { ...row, verifySecret: secret };
      },
    }),
    defineRoute({
      method: 'DELETE',
      path: '/sources/:id',
      summary: 'Archive a source',
      params: id,
      handler: async ({ params, userId }) => {
        if (!(await archiveSource(pool, userId, params.id))) throw new AppError('NOT_FOUND');
      },
    }),

    /* endpoints */
    defineRoute({
      method: 'POST',
      path: '/endpoints',
      summary: 'Create an endpoint',
      status: 201,
      body: z.object({ name, targetUrl: z.string() }),
      response: endpointSchema.extend({ signingSecret: z.string() }),
      handler: async ({ body, userId }) => {
        const secret = generateWebhookSecret();
        const targetUrl = checkUrl(body.targetUrl);
        const row = await withTx(pool, async (tx) => {
          if (!(await hasRoom(tx, userId, 'endpoints', d.config.LIMIT_ENDPOINTS)))
            throw new AppError('LIMIT_REACHED', {
              limit: 'endpoints',
              max: d.config.LIMIT_ENDPOINTS,
            });
          return createEndpoint(tx, {
            userId,
            name: body.name,
            targetUrl,
            signingSecretEncrypted: encryptSecret(secret, d.encryptionKey),
          });
        });
        return { ...row, signingSecret: secret }; // returned once
      },
    }),
    defineRoute({
      method: 'GET',
      path: '/endpoints',
      summary: 'List endpoints',
      query: pageQuery,
      response: pageOf(endpointSchema),
      handler: ({ query, userId }) => listEndpoints(pool, userId, query.limit, query.cursor),
    }),
    defineRoute({
      method: 'GET',
      path: '/endpoints/:id',
      summary: 'Get an endpoint',
      params: id,
      response: endpointSchema,
      handler: async ({ params, userId }) => found(await getEndpoint(pool, userId, params.id)),
    }),
    defineRoute({
      method: 'PATCH',
      path: '/endpoints/:id',
      summary: 'Update an endpoint',
      params: id,
      body: z.object({
        name: name.optional(),
        targetUrl: z.string().optional(),
        isActive: z.boolean().optional(),
      }),
      response: endpointSchema,
      handler: async ({ params, body, userId }) =>
        found(
          await updateEndpoint(pool, userId, params.id, {
            name: body.name,
            isActive: body.isActive,
            targetUrl: body.targetUrl === undefined ? undefined : checkUrl(body.targetUrl),
          }),
        ),
    }),
    defineRoute({
      method: 'POST',
      path: '/endpoints/:id/rotate-secret',
      summary: 'Rotate the signing secret',
      params: id,
      response: endpointSchema.extend({ signingSecret: z.string() }),
      handler: async ({ params, userId }) => {
        const secret = generateWebhookSecret();
        const row = found(
          await rotateEndpointSecret(
            pool,
            userId,
            params.id,
            encryptSecret(secret, d.encryptionKey),
          ),
        );
        return { ...row, signingSecret: secret };
      },
    }),
    defineRoute({
      method: 'DELETE',
      path: '/endpoints/:id',
      summary: 'Archive an endpoint and cancel its pending deliveries',
      params: id,
      handler: async ({ params, userId }) => {
        if (!(await archiveEndpoint(pool, userId, params.id))) throw new AppError('NOT_FOUND');
      },
    }),

    /* subscriptions */
    defineRoute({
      method: 'PUT',
      path: '/sources/:sourceId/subscriptions/:endpointId',
      summary: 'Subscribe an endpoint to a source',
      params: z.object({ sourceId: z.uuid(), endpointId: z.uuid() }),
      body: z.object({ eventTypeFilter: z.string().min(1).nullable().default(null) }),
      response: subscriptionSchema,
      handler: async ({ params, body, userId }) =>
        found(
          await putSubscription(
            pool,
            userId,
            params.sourceId,
            params.endpointId,
            body.eventTypeFilter,
          ),
        ),
    }),
    defineRoute({
      method: 'DELETE',
      path: '/sources/:sourceId/subscriptions/:endpointId',
      summary: 'Remove a subscription',
      params: z.object({ sourceId: z.uuid(), endpointId: z.uuid() }),
      handler: async ({ params, userId }) => {
        if (!(await deleteSubscription(pool, userId, params.sourceId, params.endpointId)))
          throw new AppError('NOT_FOUND');
      },
    }),
  ];
}

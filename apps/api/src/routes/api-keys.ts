import { AppError, generateApiKey, type Config } from '@webhook-lab/core';
import {
  apiKeySchema,
  createApiKey,
  hasRoom,
  listApiKeys,
  revokeApiKey,
  withTx,
} from '@webhook-lab/db';
import type pg from 'pg';
import { z } from 'zod';
import { defineRoute, type Route } from '../route';
import { id, name } from './common';

export function apiKeyRoutes(d: {
  pool: pg.Pool;
  pepper: string;
  config: Pick<Config, 'LIMIT_API_KEYS'>;
}): Route[] {
  return [
    defineRoute({
      method: 'POST',
      path: '/api-keys',
      summary: 'Create an API key (the key is returned once)',
      status: 201,
      body: z.object({ name }),
      response: apiKeySchema.extend({ key: z.string() }),
      handler: async ({ body, userId }) => {
        const k = generateApiKey(d.pepper);
        const row = await withTx(d.pool, async (tx) => {
          if (!(await hasRoom(tx, userId, 'api_keys', d.config.LIMIT_API_KEYS)))
            throw new AppError('LIMIT_REACHED', {
              limit: 'api_keys',
              max: d.config.LIMIT_API_KEYS,
            });
          return createApiKey(tx, {
            userId,
            name: body.name,
            prefix: k.prefix,
            keyHash: k.hash,
          });
        });
        return { ...row, key: k.key };
      },
    }),
    defineRoute({
      method: 'GET',
      path: '/api-keys',
      summary: 'List API keys (never their secrets)',
      response: z.object({ items: z.array(apiKeySchema) }),
      handler: async ({ userId }) => ({ items: await listApiKeys(d.pool, userId) }),
    }),
    defineRoute({
      method: 'DELETE',
      path: '/api-keys/:id',
      summary: 'Revoke an API key',
      params: id,
      handler: async ({ params, userId }) => {
        if (!(await revokeApiKey(d.pool, userId, params.id))) throw new AppError('NOT_FOUND');
      },
    }),
  ];
}

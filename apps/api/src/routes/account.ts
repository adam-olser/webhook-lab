import { AppError, type Config } from '@webhook-lab/core';
import { accountUsage, deleteAccount, endpointsNeedingAttention, withTx } from '@webhook-lab/db';
import type pg from 'pg';
import { z } from 'zod';
import { defineRoute, type Route } from '../route';

/** What must be typed to delete an account: not an id or a flag a script could send by mistake. */
const DELETE_PHRASE = 'delete my account';

const amount = z.object({ used: z.number(), max: z.number().nullable() });

export function accountRoutes(d: {
  pool: pg.Pool;
  config: Pick<
    Config,
    'LIMIT_SOURCES' | 'LIMIT_ENDPOINTS' | 'LIMIT_API_KEYS' | 'LIMIT_EVENTS_PER_DAY'
  >;
}): Route[] {
  return [
    defineRoute({
      method: 'GET',
      path: '/account/usage',
      summary: 'What the account has used against its limits (max is null without a limit)',
      response: z.object({
        unlimited: z.boolean(),
        sources: amount,
        endpoints: amount,
        apiKeys: amount,
        eventsToday: amount,
      }),
      handler: async ({ userId }) => {
        const usage = await accountUsage(d.pool, userId);
        if (usage === undefined) throw new AppError('NOT_FOUND');
        const cap = (max: number) => (usage.unlimited ? null : max);
        return {
          unlimited: usage.unlimited,
          sources: { used: usage.sources, max: cap(d.config.LIMIT_SOURCES) },
          endpoints: { used: usage.endpoints, max: cap(d.config.LIMIT_ENDPOINTS) },
          apiKeys: { used: usage.apiKeys, max: cap(d.config.LIMIT_API_KEYS) },
          eventsToday: { used: usage.eventsToday, max: cap(d.config.LIMIT_EVENTS_PER_DAY) },
        };
      },
    }),
    defineRoute({
      method: 'GET',
      path: '/account/attention',
      summary: 'Endpoints that were turned off by the service or keep failing',
      response: z.object({
        endpoints: z.array(
          z.object({ id: z.string(), name: z.string(), reason: z.enum(['disabled', 'failing']) }),
        ),
      }),
      handler: async ({ userId }) => ({
        endpoints: await endpointsNeedingAttention(d.pool, userId),
      }),
    }),
    defineRoute({
      method: 'POST',
      path: '/account/delete',
      summary: 'Delete your account and all of its data (cannot be undone)',
      body: z.object({ confirm: z.literal(DELETE_PHRASE) }),
      handler: async ({ userId }) => {
        const result = await withTx(d.pool, (tx) => deleteAccount(tx, userId));
        if (result === 'protected') throw new AppError('FORBIDDEN');
        if (result === 'missing') throw new AppError('NOT_FOUND');
      },
    }),
  ];
}

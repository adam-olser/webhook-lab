import { AppError } from '@webhook-lab/core';
import { deleteAccount, withTx } from '@webhook-lab/db';
import type pg from 'pg';
import { z } from 'zod';
import { defineRoute, type Route } from '../route';

/** What must be typed to delete an account: not an id or a flag a script could send by mistake. */
const DELETE_PHRASE = 'delete my account';

export function accountRoutes(d: { pool: pg.Pool }): Route[] {
  return [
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

import { decideDemoReceipt, decryptSecret, verifyWebhook } from '@webhook-lab/core';
import { findReceiptContext } from '@webhook-lab/db';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { z } from 'zod';

const deliveryId = z.uuid();

/**
 * The showcase's own webhook receiver, `POST /hooks/demo`. It does what a real receiver should:
 * it verifies the Standard Webhooks signature against the secret of the endpoint the delivery
 * belongs to, and refuses anything else. A few deliveries fail on their first attempts (see
 * `decideDemoReceipt`) so retries and recoveries show up on the dashboard.
 *
 * The delivery is found from `webhook-id`, which the worker sets to the delivery id. An unknown
 * id, a malformed one and a bad signature all get the same answer, so the route says nothing
 * about which deliveries exist. It never logs or stores the body or the signature.
 */
export function registerDemoReceiver(
  app: FastifyInstance,
  d: {
    readonly pool: pg.Pool;
    readonly encryptionKey: Buffer;
    readonly clock: () => number;
    readonly limit: number;
  },
): void {
  app.post(
    '/hooks/demo',
    { config: { rateLimit: { max: d.limit, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const id = deliveryId.safeParse(req.headers['webhook-id']);
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const context = id.success ? await findReceiptContext(d.pool, id.data) : undefined;
      const verified =
        context !== undefined &&
        verifyWebhook({
          secrets: context.secrets.map((s) => decryptSecret(s, d.encryptionKey)),
          headers: {
            'webhook-id': header(req.headers['webhook-id']),
            'webhook-timestamp': header(req.headers['webhook-timestamp']),
            'webhook-signature': header(req.headers['webhook-signature']),
          },
          body,
          nowSec: Math.floor(d.clock() / 1000),
        }).ok;
      const receipt = decideDemoReceipt({
        deliveryId: id.success ? id.data : '',
        attempt: context?.attempt ?? 0,
        verified,
      });
      return reply.code(receipt.status).type('text/plain').send(receipt.body);
    },
  );
}

const header = (v: string | string[] | undefined): string | undefined =>
  typeof v === 'string' ? v : undefined;

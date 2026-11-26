import { DELIVERY_QUEUE, type Queue } from '@webhook-lab/core';
import { Queue as BullQueue, type ConnectionOptions } from 'bullmq';

export function createBullQueue(connection: ConnectionOptions): Queue & { close(): Promise<void> } {
  const q = new BullQueue<{ deliveryId: string }>(DELIVERY_QUEUE, {
    connection,
    defaultJobOptions: { attempts: 1, removeOnComplete: true, removeOnFail: 1000 },
  });
  return {
    async enqueue(deliveryId, opts) {
      await q.add(
        'deliver',
        { deliveryId },
        {
          ...(opts?.delayMs === undefined ? {} : { delay: opts.delayMs }),
          ...(opts?.jobId === undefined ? {} : { jobId: opts.jobId }),
        },
      );
    },
    close: () => q.close(),
  };
}

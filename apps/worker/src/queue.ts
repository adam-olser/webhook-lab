import { DELIVERY_QUEUE, type Queue } from '@webhook-lab/core';
import { Queue as BullQueue, Worker, type ConnectionOptions } from 'bullmq';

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

export function startConsumer(
  connection: ConnectionOptions,
  handle: (deliveryId: string) => Promise<void>,
): Worker {
  const worker = new Worker<{ deliveryId: string }>(
    DELIVERY_QUEUE,
    (job) => handle(job.data.deliveryId),
    { connection: { ...connection, maxRetriesPerRequest: null }, concurrency: 5 },
  );
  // An unhandled 'error' event would crash the process; connection errors are retried by ioredis.
  worker.on('error', (e) => {
    console.error(JSON.stringify({ msg: 'worker error', err: e.message }));
  });
  return worker;
}

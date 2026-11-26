import type { DeliveryId } from './ids';

export const DELIVERY_QUEUE = 'deliveries';

/** Port: moves delivery ids only. The claim query is the guard, not the job id (ADR 1). */
export interface Queue {
  enqueue(deliveryId: DeliveryId, opts?: { delayMs?: number; jobId?: string }): Promise<void>;
}

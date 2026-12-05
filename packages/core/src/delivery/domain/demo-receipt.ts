/**
 * What the showcase's built-in receiver answers. Pure: it only decides, the route does the I/O.
 * About one delivery in five is "flaky": its first attempts get a 503 so the dashboard shows real
 * retries and a recovery. The choice depends on the delivery id alone, so a delivery behaves the
 * same however often it is looked at, and every delivery settles by the third attempt.
 */
export const FLAKY_ATTEMPTS = 2;

/**
 * One in five, from the last 32 bits of the id. Not the first: delivery ids are UUIDv7, which
 * begin with a clock, so ids created in the same minute would all get the same verdict. The tail
 * is random in v7 and in v4.
 */
export function isFlaky(deliveryId: string): boolean {
  return Number.parseInt(deliveryId.slice(-8), 16) % 5 === 0;
}

export interface Receipt {
  readonly status: 200 | 401 | 503;
  readonly body: string;
}

export function decideDemoReceipt(input: {
  readonly deliveryId: string;
  /** The attempt being answered, 1 for the first. */
  readonly attempt: number;
  /** Whether the Standard Webhooks signature checked out against the endpoint's own secret. */
  readonly verified: boolean;
}): Receipt {
  if (!input.verified) return { status: 401, body: 'signature not verified' };
  if (isFlaky(input.deliveryId) && input.attempt <= FLAKY_ATTEMPTS) {
    return { status: 503, body: 'try again shortly' };
  }
  return { status: 200, body: 'ok' };
}

import { field, str, trimSlashes } from './json.js';

export class WebhookLabError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
    this.name = 'WebhookLabError';
  }
}

export interface ClientOptions {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly fetch?: typeof fetch;
  /** For tests. */
  readonly sleep?: (ms: number) => Promise<void>;
}

const MAX_TRIES = 3;
const MAX_WAIT_S = 30;

/** What the API says went wrong: its stable error code, if the body has one. */
async function failure(res: Response, what: string): Promise<WebhookLabError> {
  let code = 'UNKNOWN';
  try {
    code = str(field(await res.json(), 'error'), 'code') || code;
  } catch {
    // keep UNKNOWN
  }
  return new WebhookLabError(`${what}: ${String(res.status)} ${code}`, res.status, code);
}

/** Sends events to a Webhook Lab source by its name, with the account's API key. */
export class WebhookLab {
  private readonly ingestKeys = new Map<string, string>();
  private readonly http: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly base: string;

  constructor(private readonly o: ClientOptions) {
    this.http = o.fetch ?? fetch;
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.base = trimSlashes(o.baseUrl);
  }

  private async ingestKey(source: string): Promise<string> {
    const known = this.ingestKeys.get(source);
    if (known !== undefined) return known;
    const res = await this.http(`${this.base}/api/v1/sources?limit=200`, {
      headers: { authorization: `Bearer ${this.o.apiKey}` },
    });
    if (!res.ok) throw await failure(res, 'could not list sources');
    const items = field(await res.json(), 'items');
    const list: unknown[] = Array.isArray(items) ? items : [];
    for (const item of list)
      if (str(item, 'name') !== '') this.ingestKeys.set(str(item, 'name'), str(item, 'ingestKey'));
    const found = this.ingestKeys.get(source);
    if (found === undefined)
      throw new WebhookLabError(`no source named "${source}"`, 404, 'NOT_FOUND');
    return found;
  }

  /**
   * Sends one event, as JSON, to the source with this name. A rate limit that clears within half
   * a minute is waited out (up to three tries); the daily limit and every other refusal throw a
   * `WebhookLabError` carrying the API's error code. Nothing is retried after a network failure,
   * because the event may have arrived.
   */
  async send(source: string, event: unknown): Promise<{ eventId: string; duplicate: boolean }> {
    const url = `${this.base}/api/v1/ingest/${await this.ingestKey(source)}`;
    for (let attempt = 1; ; attempt++) {
      const res = await this.http(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(event),
      });
      if (res.ok) {
        return { eventId: str(await res.json(), 'eventId'), duplicate: res.status === 200 };
      }
      const wait = Number(res.headers.get('retry-after') ?? '1');
      const error = await failure(res, 'could not send the event');
      const clears = error.code === 'RATE_LIMITED' && wait <= MAX_WAIT_S;
      if (!clears || attempt >= MAX_TRIES) throw error;
      await this.sleep(wait * 1000);
    }
  }
}

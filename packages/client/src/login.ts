import { WebhookLabError } from './client.js';
import { field, str, trimSlashes } from './json.js';

export interface LoginOptions {
  readonly baseUrl: string;
  readonly deviceName: string;
  /** Called once, with what the person must do. */
  readonly onCode: (v: { userCode: string; verificationUrl: string }) => void;
  readonly fetch?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
}

async function post(http: typeof fetch, url: string, body: unknown): Promise<unknown> {
  const res = await http(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok)
    throw new WebhookLabError(`sign-in failed: ${String(res.status)}`, res.status, 'LOGIN_FAILED');
  return res.json();
}

/**
 * Signs in without pasting a key: asks for a code, shows it, and waits until the person approves
 * it in the dashboard. Returns the new API key (the server hands it over once).
 */
export async function deviceLogin(o: LoginOptions): Promise<string> {
  const http = o.fetch ?? fetch;
  const sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const base = trimSlashes(o.baseUrl);
  const started = await post(http, `${base}/api/v1/cli/device`, { name: o.deviceName });
  const deviceCode = str(started, 'deviceCode');
  o.onCode({
    userCode: str(started, 'userCode'),
    verificationUrl: str(started, 'verificationUrl'),
  });
  const interval = Math.max(1, Number(field(started, 'interval')) || 5) * 1000;
  const deadline = Date.now() + (Number(field(started, 'expiresIn')) || 600) * 1000;
  while (Date.now() < deadline) {
    await sleep(interval);
    const got = await post(http, `${base}/api/v1/cli/token`, { deviceCode });
    const status = str(got, 'status');
    if (status === 'approved') return str(got, 'key');
    if (status === 'expired') break;
  }
  throw new WebhookLabError('the sign-in code expired before it was approved', 410, 'EXPIRED');
}

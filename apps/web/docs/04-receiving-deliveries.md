# Receiving deliveries

Your endpoint receives a `POST` for every delivery. Check its signature, answer quickly with a `2xx`, and handle the possibility of seeing the same delivery twice.

## What arrives

The body is the original event body, byte for byte, with the original content type. Four headers come with it:

| Header | Value |
| --- | --- |
| `webhook-id` | The id of this delivery. The same on every attempt. |
| `webhook-timestamp` | When this attempt was sent, in whole seconds. New on every attempt. |
| `webhook-signature` | One or more space-separated signatures, each `v1,<base64>`. |
| `idempotency-key` | The delivery id again, for code that looks for that name. |

## Verify the signature

Deliveries are signed with the endpoint's signing secret following [Standard Webhooks](https://www.standardwebhooks.com/). Verify before you trust anything in the body:

1. Read the **raw** body. Do not parse and re-serialise it first.
2. Reject a `webhook-timestamp` more than five minutes from now.
3. Compute `HMAC-SHA256` over `<webhook-id>.<webhook-timestamp>.<body>`, keyed with the secret (the base64 part after `whsec_`).
4. Compare it, in constant time, with each signature in the header. One match is enough.

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

export function verify(secret, headers, rawBody) {
  const id = headers['webhook-id'];
  const ts = Number(headers['webhook-timestamp']);
  if (!id || !Number.isInteger(ts) || Math.abs(Date.now() / 1000 - ts) > 300) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const mac = createHmac('sha256', key).update(`${id}.${ts}.`).update(rawBody).digest('base64');
  const expected = Buffer.from(`v1,${mac}`);
  return String(headers['webhook-signature'] ?? '')
    .split(' ')
    .some((s) => {
      const given = Buffer.from(s);
      return given.length === expected.length && timingSafeEqual(given, expected);
    });
}
```

```python
import base64, hashlib, hmac, time

def verify(secret: str, headers: dict, raw_body: bytes) -> bool:
    msg_id = headers.get("webhook-id")
    try:
        ts = int(headers.get("webhook-timestamp", ""))
    except ValueError:
        return False
    if not msg_id or abs(time.time() - ts) > 300:
        return False
    key = base64.b64decode(secret.removeprefix("whsec_"))
    mac = hmac.new(key, f"{msg_id}.{ts}.".encode() + raw_body, hashlib.sha256).digest()
    expected = "v1," + base64.b64encode(mac).decode()
    return any(hmac.compare_digest(s, expected) for s in headers.get("webhook-signature", "").split(" "))
```

During a secret rotation the header carries a signature for the old secret and one for the new one, so both keep working until the old one expires.

## Answer

| Your answer | What Webhook Lab does |
| --- | --- |
| `2xx` | The delivery succeeded. |
| `408`, `429`, any `5xx`, a redirect, a timeout (15 seconds) or a connection error | It is retried with [backoff](05-retries-and-replays.md). A `Retry-After` header is honoured, up to one hour. |
| `410 Gone` | The delivery fails and the endpoint is disabled: you have told us it is gone. |
| any other `4xx` | The delivery fails at once. A request you reject for being wrong will not become right by repeating it. |

Redirects are not followed. Only public addresses are reachable: an endpoint that resolves to a private or internal address is refused.

## You may see a delivery twice

Delivery is at least once. A response lost on its way back, or a worker restarting after sending, can cause a second attempt for a delivery you already handled. Use the `webhook-id` as an idempotency key: remember the ids you have processed, and when one comes again, answer `2xx` without doing the work again.

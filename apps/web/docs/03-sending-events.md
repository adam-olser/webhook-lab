# Sending events

Anything that can make an HTTP request can send an event: `POST` it to the source's ingest URL.

```bash
curl -X POST $BASE/api/v1/ingest/$INGEST_KEY \
  -H 'content-type: application/json' \
  -d '{"type":"order.created","id":"ord_123"}'
```

The body is stored exactly as it arrived, and the same bytes are what your endpoints receive.

## What is accepted

- **Content types:** `application/json`, `application/x-www-form-urlencoded`, `application/octet-stream` and `text/*`. Anything else is refused with `415`.
- **Size:** up to 1 MiB (1,048,576 bytes) by default. More is refused with `413`.
- **Type of the event:** the `webhook-event-type` header if you send one, otherwise the `type` field of a JSON object body. Subscription filters match this exactly. An event with neither has no type and reaches only subscriptions without a filter.

## What you get back

| Status | Meaning |
| --- | --- |
| `202` | Stored, and its deliveries created. |
| `200` | A duplicate of an event already stored (signed sources only, see below). Nothing new was created. |
| `401` | The source is signed and the signature is missing, wrong or too old. |
| `404` | No source has that ingest key. |
| `413` | The body is larger than the limit. |
| `415` | The content type is not accepted. |
| `429` | Too many requests for this source. Try again shortly. |

A `202` is sent only after the event is committed, so an accepted event is not lost.

## Signed sources

A source created with `"signed": true` verifies every event. It follows the [Standard Webhooks](https://www.standardwebhooks.com/) scheme. Send three headers:

| Header | Value |
| --- | --- |
| `webhook-id` | A unique id for this event. Also used to drop duplicates. |
| `webhook-timestamp` | The send time in whole seconds since the epoch. Anything more than five minutes from now is refused. |
| `webhook-signature` | `v1,` followed by the base64 of the HMAC-SHA256 of `<id>.<timestamp>.<body>`, keyed with the source's `verifySecret`. |

The secret looks like `whsec_...`; the part after the prefix is the base64 key. A header may carry several space-separated signatures, which is how a secret is rotated without downtime.

```js
import { createHmac } from 'node:crypto';

function sign(secret, id, timestamp, body) {
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const mac = createHmac('sha256', key).update(`${id}.${timestamp}.`).update(body).digest('base64');
  return `v1,${mac}`;
}

const body = JSON.stringify({ type: 'order.created', id: 'ord_123' });
const id = crypto.randomUUID();
const timestamp = Math.floor(Date.now() / 1000);
await fetch(`${BASE}/api/v1/ingest/${INGEST_KEY}`, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    'webhook-id': id,
    'webhook-timestamp': String(timestamp),
    'webhook-signature': sign(VERIFY_SECRET, id, timestamp, body),
  },
  body,
});
```

```python
import base64, hashlib, hmac, json, time, uuid
import requests

def sign(secret: str, msg_id: str, timestamp: int, body: bytes) -> str:
    key = base64.b64decode(secret.removeprefix("whsec_"))
    mac = hmac.new(key, f"{msg_id}.{timestamp}.".encode() + body, hashlib.sha256).digest()
    return "v1," + base64.b64encode(mac).decode()

body = json.dumps({"type": "order.created", "id": "ord_123"}).encode()
msg_id, ts = str(uuid.uuid4()), int(time.time())
requests.post(
    f"{BASE}/api/v1/ingest/{INGEST_KEY}",
    data=body,
    headers={
        "content-type": "application/json",
        "webhook-id": msg_id,
        "webhook-timestamp": str(ts),
        "webhook-signature": sign(VERIFY_SECRET, msg_id, ts, body),
    },
)
```

Sign the exact bytes you send. Re-serialising the JSON after signing changes the bytes and the signature no longer matches.

### Duplicates

For a signed source the `webhook-id` identifies the event: sending the same id again returns `200` and creates nothing, so it is safe to retry a send. For an unsigned source nothing a sender supplies can mark an event as a duplicate.

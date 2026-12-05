# Getting started

This walks one event from a source to an endpoint using the HTTP API, then shows where to see it.

You need an API key. On a fresh install, `pnpm seed` prints one; on a server, create one with the key script (see [Self-hosting](06-self-hosting.md)); signed in to the dashboard, the Access page lists your keys. Keys are shown once and stored hashed.

```bash
BASE=https://your-host.example      # where Webhook Lab runs
KEY=whk_...                          # your API key
```

## 1. Create a source

A source is one ingest URL. Name it after whatever sends the webhooks.

```bash
curl -s -X POST $BASE/api/v1/sources \
  -H "authorization: Bearer $KEY" -H 'content-type: application/json' \
  -d '{"name":"orders","signed":false}'
```

The answer has the source `id` and its `ingestKey`. Set `"signed": true` to require a signature on every event; the answer then also carries a `verifySecret`, shown once.

## 2. Create an endpoint

An endpoint is a URL of yours that should receive events. It must be a public `http` or `https` address.

```bash
curl -s -X POST $BASE/api/v1/endpoints \
  -H "authorization: Bearer $KEY" -H 'content-type: application/json' \
  -d '{"name":"my-service","targetUrl":"https://example.com/hooks/orders"}'
```

The answer has the endpoint `id` and a `signingSecret`, shown once. You will use it to [verify deliveries](04-receiving-deliveries.md).

## 3. Subscribe the endpoint to the source

```bash
curl -s -X PUT $BASE/api/v1/sources/$SOURCE_ID/subscriptions/$ENDPOINT_ID \
  -H "authorization: Bearer $KEY" -H 'content-type: application/json' -d '{}'
```

An empty body subscribes to every event of the source. Add `"eventTypeFilter": "order.created"` to receive only events of that type.

## 4. Send an event

```bash
curl -s -X POST $BASE/api/v1/ingest/$INGEST_KEY \
  -H 'content-type: application/json' \
  -d '{"type":"order.created","id":"ord_123"}'
```

`202` means the event is stored and its deliveries are created.

## 5. See what happened

Open the dashboard at `/events`. The event is there with its delivery, and the delivery with its attempts: status, response and timing. If your endpoint was down, you will see the retries.

## Next

- [Concepts](02-concepts.md) names every part.
- [Sending events](03-sending-events.md) covers signed sources and every response code.
- [Receiving deliveries](04-receiving-deliveries.md) shows how to check a delivery's signature.

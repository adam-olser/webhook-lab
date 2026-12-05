# Webhook Lab docs

Webhook Lab receives webhooks, stores them, delivers each one to the endpoints that subscribed, retries what fails and keeps every attempt on record.

The path an event takes:

1. **Receive.** A source has its own ingest URL. An event posted there is verified (for signed sources) and stored.
2. **Fan out.** One delivery is created for every endpoint subscribed to that source, in the same transaction that stores the event.
3. **Deliver.** A worker sends each delivery, signed, and retries it with backoff until it succeeds or runs out of attempts.
4. **Record.** Every attempt keeps its status, timing and response. Any finished delivery can be replayed.

## Where to start

- [Getting started](01-getting-started.md): send your first event in five minutes.
- [Concepts](02-concepts.md): sources, endpoints, subscriptions, events, deliveries and attempts.
- [Sending events](03-sending-events.md): the ingest URL, signed sources and the responses you get.
- [Receiving deliveries](04-receiving-deliveries.md): what arrives at your endpoint and how to verify it.
- [Retries and replays](05-retries-and-replays.md): the backoff, what counts as a failure, and replaying.
- [Self-hosting](06-self-hosting.md): run your own.
- [API reference](07-api-reference.md): every route, generated from the API's own OpenAPI document.

The public page at [/](/) shows live aggregate activity of this instance: counts, statuses and timings, never payloads, URLs or credentials.

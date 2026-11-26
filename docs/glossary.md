# Glossary

Ubiquitous language; code, docs and tests use these terms.

| Term | Meaning |
|---|---|
| Source | Ingress configuration; owns an ingest URL |
| Event | Immutable record of one received request (raw bytes + parsed copy) |
| Endpoint | Delivery destination; owns a signing secret |
| Subscription | Source → Endpoint link with an optional event-type filter |
| Delivery | One logical task: deliver one Event to one Endpoint. Stable `webhook-id` |
| Attempt | One HTTP send for a Delivery. Append-only |
| Claim / Lease | Conditional update that gives one worker the right to attempt a Delivery until `locked_until` |
| Replay | Return a finished Delivery to `pending` with a fresh attempt budget |
| Outcome | Classified result of an Attempt: `Success`, `Retryable`, `Permanent`, `EndpointGone`, `Blocked` |

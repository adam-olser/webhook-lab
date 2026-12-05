# Concepts

Seven words describe everything Webhook Lab does.

## Source

Where events come in. A source has an ingest URL, `POST /api/v1/ingest/<ingestKey>`. For an unsigned source the key in the URL is the only credential, so treat the URL as a secret. A signed source also requires a valid signature on every event.

## Endpoint

Where events go out: a URL of yours. Each endpoint has a signing secret, shown once when it is created, that you use to check that a delivery really came from Webhook Lab. Only public addresses are accepted.

## Subscription

A link from a source to an endpoint, with an optional event type filter. Events of that source are delivered to that endpoint, or only those whose type equals the filter.

## Event

One thing a source received: its raw body, headers that are safe to keep, a type and a time. The type is taken from the `webhook-event-type` header if present, otherwise from the `type` field of a JSON body.

## Delivery

One event going to one endpoint. If an event matches three subscriptions it has three deliveries, each retried on its own. A delivery is `pending` until it succeeds, fails for good, or is cancelled.

## Attempt

One try at a delivery: when it started, the response status, how long it took and a short excerpt of the response. A delivery has as many attempts as it needed.

## Result

The dashboard also gives each event a result, taken over all its deliveries and showing the worst:

| Result | Meaning |
| --- | --- |
| Delivered | Every delivery succeeded on its first attempt. |
| Recovered after a retry | Every delivery succeeded, but at least one needed more than one attempt. |
| Retrying | At least one delivery is still pending or in flight, and none has failed. |
| Failed | At least one delivery failed for good. |
| Cancelled | A delivery was cancelled, for example because its endpoint was disabled. |
| No delivery | No subscription matched the event. |

## What is public

The public page of an instance shows aggregate activity of the sources its operator chose: counts, statuses, timings and the names of those sources and their endpoints. It never shows payloads, URLs, headers or credentials.

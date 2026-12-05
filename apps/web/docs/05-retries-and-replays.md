# Retries and replays

A delivery that does not succeed is tried again, later each time, until it succeeds, fails for good, or uses up its attempts.

## What is retried

A timeout, a connection error, a redirect, and the responses `408`, `429` and `5xx` are retried. Any other `4xx` fails the delivery at once, and `410 Gone` also disables the endpoint. See [Receiving deliveries](04-receiving-deliveries.md) for the full table.

## The schedule

After attempt *n* the next one waits `min(1 hour, 30 seconds × 2^(n−1))`, multiplied by a random factor between 0.8 and 1.0 so that many failing deliveries do not all come back at the same moment.

| After attempt | Wait (nominal) |
| --- | --- |
| 1 | 30 seconds |
| 2 | 1 minute |
| 3 | 2 minutes |
| 4 | 4 minutes |
| 5 | 8 minutes |
| 6 | 16 minutes |
| 7 | 32 minutes |

There are 8 attempts by default, so a delivery that keeps failing is given up on after about an hour. If an endpoint answers with a `Retry-After` header, that delay is used instead of the schedule, up to a maximum of one hour.

The base delay, the attempt limit and the `Retry-After` cap are settings of the instance, so a self-hosted one may differ.

## When the attempts run out

The delivery becomes `failed` and stays on record with every attempt. Nothing is sent again by itself.

## Replay

Any finished delivery (succeeded, failed or cancelled) can be replayed from the dashboard, or with the API:

```bash
curl -s -X POST $BASE/api/v1/deliveries/$DELIVERY_ID/replay \
  -H "authorization: Bearer $KEY"
```

A replay puts the delivery back to `pending` with a fresh budget of attempts. The attempt numbers keep counting up, so the history of the earlier attempts stays intact and the new ones follow it. Replay is how you recover after fixing an endpoint that was down for longer than the retries lasted.

A delivery that is still pending or in flight cannot be replayed; it answers `409`.

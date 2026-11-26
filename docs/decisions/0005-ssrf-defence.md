# 5. Layered SSRF defence

Status: accepted

## Context

Endpoints are user-supplied URLs fetched from inside our network.

## Decision

(1) Static URL checks at create/update. (2) At send time, check an IP-literal host, then an undici `Agent` whose `connect.lookup` rejects blocked addresses and supports both callback forms. (3) `redirect: 'manual'`. (4) `ALLOW_PRIVATE_DESTINATIONS` is refused in production. IP classification uses `node:net` `BlockList`. All outbound HTTP lives in `apps/worker/src/http`.

## Consequences

Lookup is skipped for IP literals, hence the explicit host check. Both lookup forms get tests.

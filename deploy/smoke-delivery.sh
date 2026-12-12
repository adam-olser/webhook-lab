#!/usr/bin/env bash
# After a deploy: does an event sent through the public URL reach its endpoint?
#   SMOKE_INGEST_KEY=... SMOKE_API_KEY=... deploy/smoke-delivery.sh https://hooks.example.com
# Meant for a source whose endpoint is the built-in demo receiver (/hooks/demo). It sends one event, waits
# for the first attempt, and passes when that attempt got a 2xx, or the receiver's deliberate 503. A 404
# (route missing), 401 (signature wrong) or no answer fails. It does not wait for the delivery to succeed:
# the demo receiver flakes on purpose, so that would fail at random. Without both keys it does nothing.
set -euo pipefail
base="${1:?usage: smoke-delivery.sh <base-url>}"
base="${base%/}"
if [ -z "${SMOKE_INGEST_KEY:-}" ] || [ -z "${SMOKE_API_KEY:-}" ]; then
  echo 'delivery smoke test skipped: SMOKE_INGEST_KEY and SMOKE_API_KEY are not set'
  exit 0
fi
wait_seconds="${WAIT_SECONDS:-60}"
api() { curl -fsS --max-time 10 -H "authorization: Bearer $SMOKE_API_KEY" "$base/api/v1$1"; }

sent=$(curl -fsS --max-time 10 -X POST "$base/api/v1/ingest/$SMOKE_INGEST_KEY" \
  -H 'content-type: application/json' -d '{"type":"smoke.test"}') \
  || { echo 'sending the smoke event failed' >&2; exit 1; }
event=$(jq -er .eventId <<< "$sent") || { echo 'no eventId in the answer' >&2; exit 1; }

deadline=$((SECONDS + wait_seconds))
delivery=''
while [ "$SECONDS" -lt "$deadline" ]; do
  list=$(api "/events/$event/deliveries") || { echo 'reading the deliveries failed' >&2; exit 1; }
  if [ "$(jq '.items | length' <<< "$list")" = 0 ]; then
    echo 'the event made no delivery: is the smoke source subscribed to an endpoint?' >&2; exit 1
  fi
  if [ "$(jq '.items[0].attemptCount' <<< "$list")" -ge 1 ]; then delivery=$(jq -r '.items[0].id' <<< "$list"); break; fi
  sleep 2
done
[ -n "$delivery" ] || { echo "no attempt within ${wait_seconds}s: is the worker running?" >&2; exit 1; }

attempts=$(api "/deliveries/$delivery/attempts") || { echo 'reading the attempts failed' >&2; exit 1; }
code=$(jq -r '.items | last | .responseStatus // "none"' <<< "$attempts")
case "$code" in
  2??|503) echo "delivery smoke ok: first attempt got $code" ;;
  *) echo "delivery smoke FAILED: first attempt got $code (expected 2xx or 503)" >&2; exit 1 ;;
esac

#!/usr/bin/env bash
# Is the service answering? `deploy/uptime-check.sh https://hooks.example.com`. Run on a schedule from CI.
# One bad answer is not an outage (a deploy restarts the api for a few seconds), so it tries again
# before it fails. ATTEMPTS and DELAY_SECONDS are for tests.
set -euo pipefail
base="${1:?usage: uptime-check.sh <base-url>}"
base="${base%/}"
attempts="${ATTEMPTS:-4}"
delay="${DELAY_SECONDS:-20}"

for i in $(seq 1 "$attempts"); do
  if curl -fsS --max-time 15 "$base/api/v1/health/ready" > /dev/null 2>&1; then
    echo "up: $base (attempt $i)"
    exit 0
  fi
  [ "$i" -lt "$attempts" ] && sleep "$delay"
done
echo "DOWN: $base/api/v1/health/ready did not answer $attempts times in a row" >&2
exit 1

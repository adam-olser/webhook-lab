#!/usr/bin/env bash
# Post-deploy smoke test against the public URL: `deploy/smoke.sh https://hooks.example.com`.
# Goes through DNS, TLS (certificate verified), Caddy, the api and the database.
set -euo pipefail
base="${1:?usage: smoke.sh <base-url>}"
base="${base%/}"

ready=''
for _ in $(seq 1 30); do
  if curl -fsS --max-time 5 "$base/api/v1/health/ready" > /dev/null 2>&1; then ready=1; break; fi
  sleep 2
done
[ -n "$ready" ] || { echo "not ready: $base/api/v1/health/ready" >&2; exit 1; }

curl -fsS "$base/" | grep -q '<div id="root">' || { echo 'dashboard did not load' >&2; exit 1; }
curl -fsS "$base/api/v1/openapi.json" | grep -q '"openapi"' || { echo 'openapi document missing' >&2; exit 1; }
# Unauthenticated management calls must be refused.
code=$(curl -s -o /dev/null -w '%{http_code}' "$base/api/v1/sources")
[ "$code" = 401 ] || { echo "GET /sources without a key returned $code, expected 401" >&2; exit 1; }
echo "smoke ok: $base"

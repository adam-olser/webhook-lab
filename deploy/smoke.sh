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

# Into variables, not `curl | grep -q`: grep exiting early would make curl fail under pipefail.
page=$(curl -fsS "$base/") || { echo 'dashboard request failed' >&2; exit 1; }
[[ "$page" == *'<div id="root">'* ]] || { echo 'dashboard did not load' >&2; exit 1; }
# A dashboard address typed or shared directly must reach the app, not a 404.
deep=$(curl -fsS "$base/events") || { echo 'deep link /events failed' >&2; exit 1; }
[[ "$deep" == *'<div id="root">'* ]] || { echo '/events did not load the app' >&2; exit 1; }
# The docs are static pages built with the app; a broken docs build would otherwise go unseen.
docs=$(curl -fsS "$base/docs/concepts") || { echo 'docs page /docs/concepts failed' >&2; exit 1; }
[[ "$docs" == *'<title>Concepts'* ]] || { echo '/docs/concepts is not the docs page' >&2; exit 1; }
spec=$(curl -fsS "$base/api/v1/openapi.json") || { echo 'openapi request failed' >&2; exit 1; }
[[ "$spec" == *'"openapi"'* ]] || { echo 'openapi document missing' >&2; exit 1; }
# Unauthenticated management calls must be refused.
code=$(curl -s -o /dev/null -w '%{http_code}' "$base/api/v1/sources")
[ "$code" = 401 ] || { echo "GET /sources without a key returned $code, expected 401" >&2; exit 1; }
# The demo receiver is the target of the one-click demo. An unsigned request must be refused (401), not
# answered with a 404 from a build that does not have the route.
demo=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{}' "$base/hooks/demo")
[ "$demo" = 401 ] || { echo "POST /hooks/demo unsigned returned $demo, expected 401" >&2; exit 1; }
echo "smoke ok: $base"

#!/usr/bin/env bash
# Runs on the server (CI pipes it over ssh): `TAG=<sha> bash -s < deploy.sh`, or `bash -s rollback < deploy.sh`.
# Expects compose.prod.yml, Caddyfile and .env in $DEPLOY_DIR. Pulls, then starts everything and waits
# for health; migrations run first as a one-off. A failed start goes back to the previous tag.
set -euo pipefail
cd "${DEPLOY_DIR:-/opt/webhook-lab}"
dc() { docker compose --env-file .env -f compose.prod.yml "$@"; }
up() { dc up -d --wait --wait-timeout 300 --remove-orphans; }

current=$(cat .deployed-tag 2>/dev/null || true)
previous=$(cat .previous-tag 2>/dev/null || true)

if [ "${1:-}" = rollback ]; then
  [ -n "$previous" ] || { echo 'no previous tag recorded' >&2; exit 1; }
  export TAG=$previous
  dc pull
  up
  echo "$previous" > .deployed-tag
  echo "$current" > .previous-tag
  exit 0
fi

: "${TAG:?set TAG}"
export TAG
dc pull
if up; then
  # Keep the last two distinct tags: redeploying the same tag must not erase the rollback target.
  [ "$current" = "$TAG" ] || echo "$current" > .previous-tag
  echo "$TAG" > .deployed-tag
  docker image prune -f > /dev/null
  exit 0
fi

echo "deploy of $TAG failed" >&2
dc logs --tail 40 migrate api worker >&2 || true
if [ -n "$current" ] && [ "$current" != "$TAG" ]; then
  echo "rolling back to $current" >&2
  TAG=$current up || echo 'rollback did not come up either' >&2
fi
exit 1

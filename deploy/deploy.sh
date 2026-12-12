#!/usr/bin/env bash
# Runs on the server (CI pipes it over ssh): `TAG=<sha> bash -s < deploy.sh`, or `bash -s rollback < deploy.sh`.
# Expects compose.prod.yml, Caddyfile and .env in $DEPLOY_DIR. Pulls, then starts everything and waits
# for health; migrations run first as a one-off. A failed start goes back to the previous tag.
set -euo pipefail
cd "${DEPLOY_DIR:-/opt/webhook-lab}"
# stdin from /dev/null: CI pipes this script into `bash -s`, so a command that reads stdin (compose exec
# does) would swallow the rest of the script, and the deploy would end early and still report success.
dc() { docker compose --env-file .env -f compose.prod.yml "$@" < /dev/null; }
up() { dc up -d --wait --wait-timeout 300 --remove-orphans; }
# Caddy bind-mounts the Caddyfile, so `up` alone never notices a change. Reload before `up`: the api
# restart is what the new config (retries while it is down) has to cover. A bad file fails the reload
# and the old config keeps serving.
reload_caddy() {
  dc exec -T caddy caddy reload --config /etc/caddy/Caddyfile || echo 'caddy reload failed, keeping the old config' >&2
}
# A bare `docker compose up` run by hand has no TAG and would start the stale local `:latest`. Writing
# the deployed tag into .env makes it start the same version the deploy installed.
pin_tag() {
  { grep -v '^TAG=' .env || true; echo "TAG=$1"; } > .env.new
  cat .env.new > .env # not mv: keep the file's owner and mode
  rm .env.new
}

current=$(cat .deployed-tag 2>/dev/null || true)
previous=$(cat .previous-tag 2>/dev/null || true)

if [ "${1:-}" = rollback ]; then
  [ -n "$previous" ] || { echo 'no previous tag recorded' >&2; exit 1; }
  export TAG=$previous
  dc pull
  reload_caddy
  up
  pin_tag "$previous"
  echo "$previous" > .deployed-tag
  echo "$current" > .previous-tag
  exit 0
fi

: "${TAG:?set TAG}"
export TAG
dc pull
reload_caddy
if up; then
  # Keep the last two distinct tags: redeploying the same tag must not erase the rollback target.
  [ "$current" = "$TAG" ] || echo "$current" > .previous-tag
  echo "$TAG" > .deployed-tag
  pin_tag "$TAG"
  docker image prune -f > /dev/null
  exit 0
fi

echo "deploy of $TAG failed" >&2
dc logs --tail 40 migrate api worker >&2 || true
if [ -n "$current" ] && [ "$current" != "$TAG" ]; then
  echo "rolling back to $current" >&2
  if TAG=$current up; then pin_tag "$current"; else echo 'rollback did not come up either' >&2; fi
fi
exit 1

#!/usr/bin/env bash
# Lets a GitHub account sign in as an existing user (run once, on the server):
#   ./link-github.sh <email-or-user-id> <github-numeric-id>
#   ./link-github.sh <email-or-user-id> --github-login <login>
# The numeric id is what is trusted (a login can be renamed). Never creates a user.
set -euo pipefail
cd "${DEPLOY_DIR:-/opt/webhook-lab}"
# The image the last deploy installed. Unset, compose would use a stale local `latest`.
export TAG="${TAG:-$(cat .deployed-tag)}"
[ "$#" -ge 2 ] || { echo 'usage: ./link-github.sh <email-or-user-id> <github-id> | --github-login <login>' >&2; exit 2; }
exec docker compose --env-file .env -f compose.prod.yml run --rm -T api \
  ./node_modules/.bin/tsx src/scripts/link-identity.ts "$@"

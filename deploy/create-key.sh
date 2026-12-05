#!/usr/bin/env bash
# Prints a new API key (shown once) for an existing user:
#   ./create-key.sh <email-or-user-id> [--new-user]
# A user is created only with --new-user, so a mistyped email cannot silently make an empty account.
set -euo pipefail
cd "${DEPLOY_DIR:-/opt/webhook-lab}"
# The image the last deploy installed. Unset, compose would use a stale local `latest`.
export TAG="${TAG:-$(cat .deployed-tag)}"
[ "$#" -ge 1 ] || { echo 'usage: ./create-key.sh <email-or-user-id> [--new-user]' >&2; exit 2; }
# -T: no terminal needed, so this also works over ssh.
exec docker compose --env-file .env -f compose.prod.yml run --rm -T api \
  ./node_modules/.bin/tsx src/scripts/create-api-key.ts "$@"

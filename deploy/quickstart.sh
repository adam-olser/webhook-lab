#!/usr/bin/env bash
# Starts Webhook Lab on this machine with Docker and prints an API key for it:
#   ./quickstart.sh
# Secrets are made once and kept in .env.quickstart (next to this script). Run it again any time;
# it only starts what is not running and prints a new key.
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -f .env.quickstart ]; then
  umask 077
  {
    echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)"
    echo "API_KEY_HASH_SECRET=$(openssl rand -hex 32)"
    echo "ENCRYPTION_KEY=$(openssl rand -base64 32)"
  } > .env.quickstart
fi

compose() { docker compose --env-file .env.quickstart -f compose.quickstart.yml "$@"; }

compose up -d --wait
echo
echo 'Your API key (shown once; run this script again for another):'
compose exec -T api ./node_modules/.bin/tsx src/scripts/create-api-key.ts admin@webhook-lab.local --new-user
echo
echo 'Open http://localhost:3000/events, paste the key, and press "Set up a demo for me".'
echo 'Stop it with: docker compose --env-file .env.quickstart -f compose.quickstart.yml down'

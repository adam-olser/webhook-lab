#!/usr/bin/env bash
# Keeps a DuckDNS name pointed at this VM. A Google Cloud VM's free (ephemeral) external IP changes
# whenever the VM is stopped and started, and a reserved static IP can be billed, so update DNS from the
# VM itself every few minutes. Reads DUCKDNS_DOMAIN (the name without .duckdns.org) and DUCKDNS_TOKEN
# from .env. DuckDNS detects the address from the request when ip= is empty.
set -euo pipefail
cd "${DEPLOY_DIR:-/opt/webhook-lab}"
set -a
# shellcheck disable=SC1091
. ./.env
set +a
: "${DUCKDNS_DOMAIN:?set DUCKDNS_DOMAIN}" "${DUCKDNS_TOKEN:?set DUCKDNS_TOKEN}"
reply=$(curl -fsS --max-time 20 "https://www.duckdns.org/update?domains=${DUCKDNS_DOMAIN}&token=${DUCKDNS_TOKEN}&ip=")
[ "$reply" = OK ] || { echo "duckdns update failed: $reply" >&2; exit 1; }

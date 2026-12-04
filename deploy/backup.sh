#!/usr/bin/env bash
# Nightly Postgres backup: pg_dump -> age (public key, so the server cannot read old backups back)
# -> rclone to object storage, then prune. Postgres is the only copy of the data (ADR 0001).
# Config in $DEPLOY_DIR/backup.env (see backup.env.example). Exits non-zero on any failure.
set -euo pipefail
cd "${DEPLOY_DIR:-/opt/webhook-lab}"
set -a
# shellcheck disable=SC1091
. ./backup.env
set +a
: "${AGE_RECIPIENT:?set AGE_RECIPIENT}" "${BACKUP_REMOTE:?set BACKUP_REMOTE}"
PG_CMD="${PG_CMD:-docker compose --env-file .env -f compose.prod.yml exec -T postgres}"

name="webhook-lab-$(date -u +%Y%m%dT%H%M%SZ).dump.age"
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT

# pipefail: a failing pg_dump aborts here instead of uploading a truncated file.
# shellcheck disable=SC2086
$PG_CMD pg_dump -U webhook -d webhook_lab --format=custom | age -r "$AGE_RECIPIENT" -o "$tmp"
[ -s "$tmp" ] || { echo 'backup is empty' >&2; exit 1; }

rclone copyto "$tmp" "$BACKUP_REMOTE/$name"
# Only our own files, only old ones.
rclone delete "$BACKUP_REMOTE" --include 'webhook-lab-*.dump.age' --min-age "${KEEP_DAYS:-14}d"

# Optional dead-man's switch (e.g. healthchecks.io): silence means the backup stopped.
[ -z "${PING_URL:-}" ] || curl -fsS --retry 3 --max-time 10 "$PING_URL" > /dev/null
echo "backup ok: $name"

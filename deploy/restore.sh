#!/usr/bin/env bash
# Restore a backup into Postgres. Destructive (drops and recreates objects), so it needs CONFIRM=yes.
#   rclone copyto "$BACKUP_REMOTE/<name>" backup.dump.age
#   CONFIRM=yes deploy/restore.sh backup.dump.age ~/age-identity.txt
# The age identity (private key) is kept off the server; copy it here only for a restore.
# Stop the api and worker first (`docker compose stop api worker`) so nothing writes meanwhile.
set -euo pipefail
file="${1:?usage: restore.sh <backup.dump.age> <age-identity-file>}"
identity="${2:?usage: restore.sh <backup.dump.age> <age-identity-file>}"
[ "${CONFIRM:-}" = yes ] || { echo 'refusing: set CONFIRM=yes to overwrite the database' >&2; exit 1; }
PG_CMD="${PG_CMD:-docker compose --env-file .env -f compose.prod.yml exec -T postgres}"
# shellcheck disable=SC2086
age -d -i "$identity" "$file" |
  $PG_CMD pg_restore -U webhook -d "${RESTORE_DB:-webhook_lab}" --clean --if-exists --no-owner --exit-on-error
echo "restored $file into ${RESTORE_DB:-webhook_lab}"

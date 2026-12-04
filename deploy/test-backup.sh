#!/usr/bin/env bash
# Proves the backup is restorable: seed Postgres 18, run the real backup.sh (age + rclone to a local
# directory), restore into a second database with the real restore.sh, compare. Needs docker, age, rclone.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
c=wlbackuptest-$$
cleanup() { docker rm -f "$c" > /dev/null 2>&1 || true; rm -rf "$work"; }
trap cleanup EXIT

docker run -d --name "$c" -e POSTGRES_USER=webhook -e POSTGRES_PASSWORD=test -e POSTGRES_DB=webhook_lab postgres:18 > /dev/null
# The image runs a temporary server while it initialises, then restarts: pg_isready passes on the
# temporary one. The real server is the second "ready to accept connections" in the log.
for _ in $(seq 1 60); do
  [ "$(docker logs "$c" 2>&1 | grep -c 'ready to accept connections')" -ge 2 ] && break
  sleep 1
done
docker exec "$c" psql -U webhook -d webhook_lab -c 'SELECT 1' > /dev/null
psql() { docker exec -i "$c" psql -U webhook -v ON_ERROR_STOP=1 -tA "$@"; }

psql -d webhook_lab > /dev/null <<'SQL'
CREATE TABLE events (id uuid PRIMARY KEY DEFAULT uuidv7(), body jsonb NOT NULL, raw bytea NOT NULL);
INSERT INTO events (body, raw)
SELECT jsonb_build_object('n', n, 'text', 'héllo ' || n), decode(md5(n::text), 'hex') FROM generate_series(1, 500) n;
SQL
fingerprint() {
  psql -d "$1" -c "SELECT count(*) || ' ' || md5(string_agg(id::text || body::text || encode(raw, 'hex'), ',' ORDER BY id)) FROM events"
}
want=$(fingerprint webhook_lab)

age-keygen -o "$work/identity.txt" 2> /dev/null
mkdir "$work/remote"
cat > "$work/backup.env" <<EOF2
AGE_RECIPIENT=$(age-keygen -y "$work/identity.txt")
BACKUP_REMOTE=$work/remote
KEEP_DAYS=14
EOF2
# An old backup (must be pruned) and an unrelated file (must stay).
touch -d '30 days ago' "$work/remote/webhook-lab-20200101T000000Z.dump.age"
touch -d '30 days ago' "$work/remote/keep-me.txt"

export DEPLOY_DIR="$work" PG_CMD="docker exec -i $c"
"$here/backup.sh"

backup=$(find "$work/remote" -name 'webhook-lab-2*Z.dump.age' -newer "$work/backup.env")
[ "$(echo "$backup" | wc -l)" = 1 ] || { echo "expected one new backup, got: $backup" >&2; exit 1; }
[ ! -e "$work/remote/webhook-lab-20200101T000000Z.dump.age" ] || { echo 'old backup was not pruned' >&2; exit 1; }
[ -e "$work/remote/keep-me.txt" ] || { echo 'pruning removed an unrelated file' >&2; exit 1; }
! grep -q 'héllo' "$backup" || { echo 'backup is not encrypted' >&2; exit 1; }

# Restoring needs the explicit confirmation, and the right key.
if "$here/restore.sh" "$backup" "$work/identity.txt" 2> /dev/null; then echo 'restore ran without CONFIRM' >&2; exit 1; fi
age-keygen -o "$work/wrong.txt" 2> /dev/null
if CONFIRM=yes RESTORE_DB=restored "$here/restore.sh" "$backup" "$work/wrong.txt" 2> /dev/null; then
  echo 'restore worked with the wrong key' >&2; exit 1
fi

psql -d postgres -c 'CREATE DATABASE restored' > /dev/null
CONFIRM=yes RESTORE_DB=restored "$here/restore.sh" "$backup" "$work/identity.txt"
got=$(fingerprint restored)
[ "$want" = "$got" ] || { echo "restored data differs: want [$want] got [$got]" >&2; exit 1; }
echo "backup and restore ok ($got)"

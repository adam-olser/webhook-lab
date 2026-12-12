#!/usr/bin/env bash
# Runs deploy.sh the way CI does (piped into `bash -s` over ssh) with a fake docker, and checks it
# gets to the end: pulls, reloads Caddy, starts the stack, records and pins the tag.
# A command that reads stdin (docker compose exec does) must not eat the rest of the script.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/bin" "$tmp/app"

# A docker that logs every call, and, for `exec`, reads all of stdin like the real one does.
cat > "$tmp/bin/docker" <<'SH'
#!/usr/bin/env bash
echo "docker $*" >> "$FAKE_LOG"
case " $* " in *" exec "*) cat > /dev/null ;; esac
SH
chmod +x "$tmp/bin/docker"
printf 'DOMAIN=x\nTAG=latest\n' > "$tmp/app/.env"
echo oldtag > "$tmp/app/.deployed-tag"

export FAKE_LOG="$tmp/log" PATH="$tmp/bin:$PATH" DEPLOY_DIR="$tmp/app"
: > "$FAKE_LOG"
TAG=newtag bash -s < "$here/deploy.sh"

fail() { echo "FAIL: $1"; cat "$FAKE_LOG"; exit 1; }
grep -q ' pull' "$FAKE_LOG" || fail 'did not pull'
grep -q ' exec ' "$FAKE_LOG" || fail 'did not reload caddy'
grep -q ' up -d' "$FAKE_LOG" || fail 'did not start the stack: the script stopped early'
[ "$(cat "$tmp/app/.deployed-tag")" = newtag ] || fail '.deployed-tag was not written'
[ "$(cat "$tmp/app/.previous-tag")" = oldtag ] || fail '.previous-tag was not kept'
grep -qx 'TAG=newtag' "$tmp/app/.env" || fail 'TAG was not pinned in .env'
[ "$(grep -c '^TAG=' "$tmp/app/.env")" = 1 ] || fail 'TAG appears more than once in .env'
grep -qx 'DOMAIN=x' "$tmp/app/.env" || fail 'the rest of .env was lost'
echo 'ok   deploy.sh runs to the end when piped into bash'

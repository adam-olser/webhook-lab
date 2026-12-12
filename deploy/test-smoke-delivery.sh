#!/usr/bin/env bash
# Tests smoke-delivery.sh against a fake service. `deploy/test-smoke-delivery.sh`
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
tmp=$(mktemp -d)
trap 'kill "${pid:-0}" 2>/dev/null || true; rm -rf "$tmp"' EXIT

cat > "$tmp/fake.py" <<'PY'
import json, os, sys
from http.server import BaseHTTPRequestHandler, HTTPServer
MODE = os.environ["MODE"]
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def send(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code); self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data))); self.end_headers(); self.wfile.write(data)
    def do_POST(self):
        self.rfile.read(int(self.headers.get("content-length", 0)))
        self.send(202, {"eventId": "e1"})
    def do_GET(self):
        if self.path.endswith("/events/e1/deliveries"):
            items = [] if MODE == "nodelivery" else [{"id": "d1", "attemptCount": 0 if MODE == "noattempt" else 1}]
            self.send(200, {"items": items})
        elif self.path.endswith("/deliveries/d1/attempts"):
            status = {"ok": 200, "flake": 503, "missing": 404}.get(MODE, 200)
            self.send(200, {"items": [{"attemptNumber": 1, "responseStatus": status}]})
        else:
            self.send(404, {})
s = HTTPServer(("127.0.0.1", 0), H)
print(s.server_address[1], flush=True)
s.serve_forever()
PY

run() { # mode, expected exit
  MODE=$1 python3 "$tmp/fake.py" > "$tmp/port" & pid=$!
  until [ -s "$tmp/port" ]; do sleep 0.1; done
  set +e
  SMOKE_INGEST_KEY=k SMOKE_API_KEY=a WAIT_SECONDS=3 "$here/smoke-delivery.sh" "http://127.0.0.1:$(cat "$tmp/port")" > "$tmp/out" 2>&1
  code=$?
  set -e
  kill "$pid"; wait "$pid" 2>/dev/null || true; : > "$tmp/port"
  [ "$code" = "$2" ] || { echo "FAIL $1: exit $code, wanted $2"; cat "$tmp/out"; exit 1; }
  echo "ok   $1 -> exit $code"
}

run ok 0
run flake 0
run missing 1
run nodelivery 1
run noattempt 1
out=$(env -u SMOKE_INGEST_KEY -u SMOKE_API_KEY "$here/smoke-delivery.sh" http://127.0.0.1:9)
[[ "$out" == *skipped* ]] || { echo 'FAIL: should skip without keys'; exit 1; }
echo 'ok   skipped without keys'

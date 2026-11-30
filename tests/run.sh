#!/bin/bash
# Runs every server test on a CLEAN local copy of the database. Never touches the live app.
# Order matters: fulltest creates the test logins the others use.
#   ./tests/run.sh            (from the SNOOKER CLUB folder)
set -e
cd "$(dirname "$0")/../cloud"
PORT=8787
if lsof -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Port $PORT is busy — stop the local server first (wiping the DB under a running server breaks it)."; exit 1
fi
rm -rf .wrangler/state
npx wrangler d1 execute snooker-club --local --file=schema.sql >/dev/null 2>&1
npx wrangler dev --port $PORT --ip 127.0.0.1 >/tmp/snooker-test-server.log 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
for i in $(seq 1 40); do curl -s "http://127.0.0.1:$PORT/api/status" >/dev/null 2>&1 && break; sleep 0.5; done
FAIL=0
for t in fulltest cigtest daytest udhaartest teatest partialtest owedtest removetest tabletea headtest udhaaraddtest teamadetest renametest defaultertest carrytest deletetest daysplittest adjusttest pendingudhaartest paiddeletetest; do
  FULL=$(node "../tests/$t.mjs" 2>&1) || true; echo "$FULL" | grep FAIL || true; OUT=$(echo "$FULL" | tail -1)
  echo "$t: $OUT"
  echo "$OUT" | grep -q ", 0 fail" || FAIL=1
done
[ $FAIL = 0 ] && echo "ALL PASS" || { echo "SOMETHING FAILED — do not deploy"; exit 1; }

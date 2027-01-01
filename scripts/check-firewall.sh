#!/bin/sh
# Run from outside the home network: every path must answer 403.
set -eu
for path in / /index.html /icon.svg /api/board /api/live /media/x; do
  for try in 1 2 3 4 5; do
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$BOARD_URL$path" || true)
    [ "$code" = 403 ] && break
    sleep 3
  done
  echo "$path $code"
  [ "$code" = 403 ] || { echo "Expected 403. The firewall is not blocking outsiders." >&2; exit 1; }
done

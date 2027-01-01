#!/bin/sh
# Deploys the code without printing any address. Actions logs are public, and
# wrangler can echo live settings, which include the home IP.
set -u
cd "$(dirname "$0")/.."
log=$(mktemp)
trap 'rm -f "$log"' EXIT
if npx wrangler deploy --config wrangler.production.jsonc >"$log" 2>&1; then
  echo "Deployed."
else
  echo "Deploy failed:"
  grep -iE 'error|code:' "$log" | sed -E 's/[0-9]{1,3}(\.[0-9]{1,3}){3}/[address]/g; s/[0-9a-fA-F]{0,4}(:[0-9a-fA-F]{0,4}){2,}/[address]/g'
  exit 1
fi

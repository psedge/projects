#!/bin/sh
# Terraform uploads whatever is in this folder, so an old or half-finished
# checkout would replace newer code already deployed from GitHub.
set -eu
cd "$(dirname "$0")/.."
git fetch -q origin main
if [ -n "$(git status --porcelain)" ] || [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]; then
  echo "This checkout differs from origin/main. Commit, push or pull first." >&2
  exit 1
fi

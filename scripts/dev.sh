#!/usr/bin/env bash
# Runs the broker and the gateway together, each with only its own settings. Ctrl+C stops both.
set -euo pipefail
cd "$(dirname "$0")/.."
npx tsc -p tsconfig.build.json
trap 'kill $(jobs -p) 2>/dev/null; wait' EXIT
trap 'exit 0' INT TERM
node --env-file=.env.broker dist/broker/main.js &
BROKER=$!
node --env-file=.env dist/gateway.js &
GATEWAY=$!
# If either stops, stop the other. (macOS bash 3.2 has no "wait -n".)
while kill -0 "$BROKER" 2>/dev/null && kill -0 "$GATEWAY" 2>/dev/null; do sleep 1; done
exit 1

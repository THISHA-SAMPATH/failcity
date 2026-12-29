#!/usr/bin/env bash
# Builds everything and runs the game at http://localhost:8080 until Ctrl+C.
set -euo pipefail
cd "$(dirname "$0")"
(cd web && { [ -d node_modules ] || npm ci; } && npm run build)
bin="$(mktemp -d)"
trap 'kill $(jobs -p) 2>/dev/null || true; wait; rm -r "$bin"' EXIT
cd server
go build -o "$bin/" ./cmd/match ./cmd/gateway
"$bin/match" &
"$bin/gateway" &
echo "Open http://localhost:8080"
# If either one stops, the other is no use.
wait -n

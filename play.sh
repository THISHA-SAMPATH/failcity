#!/usr/bin/env bash
# Builds everything and runs the game at http://localhost:8080 until Ctrl+C.
# Two match servers run. If one stops, the other one goes on with its matches,
# and it is started again. To see that: pkill -9 -x match-a, and then match-b.
set -euo pipefail
cd "$(dirname "$0")"

# The same version as in docker-compose.yml and in CI. It is built once.
nats_version=2.15.4
tools="${XDG_CACHE_HOME:-$HOME/.cache}/failcity/nats-$nats_version"
data="${XDG_STATE_HOME:-$HOME/.local/state}/failcity/nats"

(cd web && { [ -d node_modules ] || npm ci; } && npm run build)
bin="$(mktemp -d)"
nats=""
stop() {
  trap - EXIT INT TERM
  # The match servers first, because they still have to save their rooms.
  [ -z "${game:-}" ] || kill $game 2>/dev/null || true
  [ -z "${game:-}" ] || wait $game 2>/dev/null || true
  [ -z "$nats" ] || kill "$nats" 2>/dev/null || true
  wait
  rm -r "$bin"
}
trap stop EXIT
trap 'exit 130' INT TERM
(cd server && go build -o "$bin/" ./cmd/match ./cmd/gateway)
cp "$bin/match" "$bin/match-a" # a name each, so that one can be stopped alone
mv "$bin/match" "$bin/match-b"

if [ -n "${NATS_URL:-}" ]; then
  echo "Using the NATS at NATS_URL."
elif (exec 3<>/dev/tcp/127.0.0.1/4222) 2>/dev/null; then
  echo "Using the NATS that is already running."
else
  [ -x "$tools/nats-server" ] || (cd server && GOBIN="$tools" go install "github.com/nats-io/nats-server/v2@v$nats_version")
  mkdir -p "$data"
  # A session of its own, so that Ctrl+C does not stop it before the match servers.
  setsid "$tools/nats-server" -a 127.0.0.1 -p 4222 -js -sd "$data" -l "$data/nats.log" &
  nats=$!
fi
export NATS_URL="${NATS_URL:-nats://127.0.0.1:4222}"

cd server
# 8082 belongs to the city service.
addr_a="${MATCH_ADDR:-127.0.0.1:8081}"
addr_b="${MATCH_ADDR_B:-127.0.0.1:8083}"
export MATCH_URL="ws://$addr_a/play,ws://$addr_b/play"
# Lets a host choose that the game kills one of its own servers.
export STORM="${STORM:-on}"
again() {
  trap 'kill "$match" 2>/dev/null; wait "$match"; exit' TERM INT
  while true; do
    MATCH_ADDR="$2" "$bin/$1" &
    match=$!
    wait "$match" || true
    echo "$1 has stopped. It starts again in 2 seconds."
    sleep 2 &
    wait $!
  done
}
again match-a "$addr_a" &
game=$!
again match-b "$addr_b" &
game="$game $!"
"$bin/gateway" &
game="$game $!"
echo "Open http://localhost:8080"
# Without the gateway nobody can play.
wait "$!"

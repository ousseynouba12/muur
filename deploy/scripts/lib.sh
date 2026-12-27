#!/usr/bin/env bash
# Shared helpers for the deploy scripts. Every script runs from deploy/ (the Compose project).
set -euo pipefail
DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$DEPLOY_DIR"
[ -f .env ] || { echo "deploy/.env is missing (copy .env.example)." >&2; exit 1; }
# shellcheck disable=SC1091
set -a; . ./.env; set +a
dc() { docker compose "$@"; }
log() { printf '[%s] %s\n' "$(date -u +%H:%M:%S)" "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }
env_value() { # env_value FILE KEY — reads one value from an env file without sourcing it
  sed -n "s/^$2=//p" "$1" | tail -1 | sed 's/^"//; s/"$//'
}
wait_healthy() { # wait_healthy SERVICE [SECONDS]
  local svc=$1 limit=${2:-180} id state
  for _ in $(seq 1 "$limit"); do
    id=$(dc ps -q "$svc" 2>/dev/null || true)
    if [ -n "$id" ]; then
      state=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id")
      [ "$state" = healthy ] || [ "$state" = running -a "$svc" = beat ] && return 0
    fi
    sleep 1
  done
  die "$svc is not healthy after ${limit}s (docker compose logs $svc)"
}

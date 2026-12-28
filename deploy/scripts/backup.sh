#!/usr/bin/env bash
# Encrypted backup (restic): PostgreSQL dump, media, and the server configuration (env files,
# certificates, cloudflared, release history). Repository and password: env/backup.env.
#   ./scripts/backup.sh                 full backup: database + media (online; pg_dump is
#                                       transactionally consistent)
#   ./scripts/backup.sh --scope db      database only (scheduled every 6 hours)
#   ./scripts/backup.sh --scope media   media only (scheduled daily)
#   ./scripts/backup.sh --final         migration: maintenance window — Studio, storefront, worker
#                                       and beat are stopped first so nothing changes, and stay
#                                       stopped (implies a full backup)
#   ./scripts/backup.sh --final --resume   same, then restart everything afterwards
#   ./scripts/backup.sh --check         verifies the repository and reads back 5% of its data
# Every snapshot also carries the configuration (small, deduplicated). Snapshots are tagged
# `murideen` plus their scope (`db`, `media`, `full`); restore.sh picks the newest of each.
# Scheduling: scripts/install-backup-timers.sh. Runs are serialised by a lock file.
. "$(dirname "$0")/lib.sh"
FINAL=0; RESUME=0; SCOPE=full; CHECK=0
while [ $# -gt 0 ]; do
  case $1 in
    --final) FINAL=1;; --resume) RESUME=1;; --check) CHECK=1;;
    --scope) SCOPE=${2:-}; shift;;
    *) die "unknown option $1";;
  esac
  shift
done
case $SCOPE in db|media|full) ;; *) die "--scope must be db, media or full";; esac
[ $FINAL = 1 ] && SCOPE=full
[ -f env/backup.env ] || die "env/backup.env is missing (copy env/backup.env.example)"
set -a; . env/backup.env; set +a
: "${RESTIC_REPOSITORY:?}" "${RESTIC_PASSWORD_FILE:?}"
[ -r "$RESTIC_PASSWORD_FILE" ] || die "cannot read RESTIC_PASSWORD_FILE ($RESTIC_PASSWORD_FILE)"
RESTIC_IMAGE=restic/restic:0.18.1@sha256:39d9072fb5651c80d75c7a811612eb60b4c06b32ffe87c2e9f3c7222e1797e76
mkdir -p "$DEPLOY_DIR/backups"; chmod 700 "$DEPLOY_DIR/backups"
# One backup at a time (the scheduled database and media runs, or a manual run).
if command -v flock >/dev/null; then
  exec 9>"$DEPLOY_DIR/backups/.lock"
  flock -w 3600 9 || die "another backup is still running"
fi
# Helper containers run as the invoking user: the staging area stays private (0700) to that user.
RUN_AS=(--user "$(id -u):$(id -g)")
CACHE="${XDG_CACHE_HOME:-$HOME/.cache}/murideen-restic"; mkdir -p "$CACHE"; chmod 700 "$CACHE"
STAGE=""
restic() {
  local mounts=(-v "$RESTIC_PASSWORD_FILE:/run/restic-password:ro" -v "$CACHE:/cache")
  [ -n "$STAGE" ] && mounts+=(-v "$STAGE:/data:ro")
  local repo=$RESTIC_REPOSITORY
  if [[ "$RESTIC_REPOSITORY" == /* ]]; then mkdir -p "$RESTIC_REPOSITORY"; chmod 700 "$RESTIC_REPOSITORY"; mounts+=(-v "$RESTIC_REPOSITORY:/repo"); repo=/repo; fi
  docker run --rm "${RUN_AS[@]}" --env-file env/backup.env -e RESTIC_REPOSITORY="$repo" -e RESTIC_PASSWORD_FILE=/run/restic-password \
    -e RESTIC_HOST=murideen -e RESTIC_CACHE_DIR=/cache "${mounts[@]}" "$RESTIC_IMAGE" "$@"
}
if [ $CHECK = 1 ]; then
  log "checking the repository (structure + 5% of the data)"
  restic check --read-data-subset=5%
  restic snapshots --compact --latest 3
  exit 0
fi
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
STAGE="$DEPLOY_DIR/backups/stage-$STAMP"; mkdir -p "$STAGE"; chmod 700 "$STAGE"
trap 'rm -rf "$STAGE"' EXIT
if [ $FINAL = 1 ]; then
  log "maintenance window: stopping Studio, storefront, worker and beat"
  dc stop studio storefront worker beat
fi
if [ $SCOPE != media ]; then
  log "PostgreSQL dump"
  dc exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc --no-owner' > "$STAGE/saleor.dump"
  [ -s "$STAGE/saleor.dump" ] || die "empty database dump"
fi
if [ $SCOPE != db ]; then
  log "media"
  docker run --rm "${RUN_AS[@]}" -v "${COMPOSE_PROJECT_NAME:-murideen}_media:/media:ro" -v "$STAGE:/out" alpine:3.22@sha256:49340b346798875b5592e5d420241f2f9cfba5f47e62ebb1446a1b34734e898f \
    tar -C /media -czf /out/media.tar.gz .
fi
log "configuration"
tar -C "$DEPLOY_DIR" -czf "$STAGE/config.tar.gz" .env env certs cloudflared $( [ -f .release-history ] && echo .release-history ) 2>/dev/null
printf 'created=%s\nscope=%s\nfinal=%s\nhost=%s\nstudio=%s\nstorefront=%s\n' "$STAMP" "$SCOPE" "$FINAL" "$SHOP_HOST" "${STUDIO_IMAGE:-}" "${STOREFRONT_IMAGE:-}" > "$STAGE/MANIFEST"
restic cat config >/dev/null 2>&1 || { log "initialising the restic repository"; restic init; }
TAGS=(--tag "murideen,$SCOPE"); [ $FINAL = 1 ] && TAGS=(--tag "murideen,$SCOPE,final")
# One tar stream per snapshot (restic reads it from stdin): portable across hosts and file systems.
log "upload ($SCOPE)"
restic backup --stdin-from-command --stdin-filename murideen-backup.tar "${TAGS[@]}" --quiet -- tar -C /data -cf - .
# Retention per scope (database: every 6 hours for 2 days, then daily, weekly, monthly). Unused data
# is pruned on the daily runs only, to keep the 6-hourly runs short.
PRUNE=(); [ $SCOPE != db ] && PRUNE=(--prune)
restic forget --group-by host,tags --keep-last 8 --keep-daily 14 --keep-weekly 8 --keep-monthly 12 --keep-tag final ${PRUNE[@]+"${PRUNE[@]}"} --quiet
restic snapshots --compact --latest 2 --tag "murideen,$SCOPE"
if [ $FINAL = 1 ] && [ $RESUME = 1 ]; then log "restarting"; dc up -d; fi
log "backup $STAMP ($SCOPE) done$( [ $FINAL = 1 ] && [ $RESUME = 0 ] && echo ' — applications stay STOPPED (maintenance window)')"

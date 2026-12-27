#!/usr/bin/env bash
# Encrypted backup (restic): PostgreSQL dump, media, and the server configuration (env files,
# certificates, cloudflared, release history). Repository and password: env/backup.env.
#   ./scripts/backup.sh            routine backup (online; pg_dump is transactionally consistent)
#   ./scripts/backup.sh --final    migration: maintenance window — Studio, storefront, worker and
#                                  beat are stopped first so nothing changes, and stay stopped
#   ./scripts/backup.sh --final --resume   same, then restart everything afterwards
. "$(dirname "$0")/lib.sh"
FINAL=0; RESUME=0
for a in "$@"; do case $a in --final) FINAL=1;; --resume) RESUME=1;; *) die "unknown option $a";; esac; done
[ -f env/backup.env ] || die "env/backup.env is missing (copy env/backup.env.example)"
set -a; . env/backup.env; set +a
: "${RESTIC_REPOSITORY:?}" "${RESTIC_PASSWORD_FILE:?}"
RESTIC_IMAGE=restic/restic:0.18.1@sha256:39d9072fb5651c80d75c7a811612eb60b4c06b32ffe87c2e9f3c7222e1797e76
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
STAGE="$DEPLOY_DIR/backups/stage-$STAMP"; mkdir -p "$STAGE"; chmod 700 "$DEPLOY_DIR/backups" "$STAGE"
trap 'rm -rf "$STAGE"' EXIT
if [ $FINAL = 1 ]; then
  log "maintenance window: stopping Studio, storefront, worker and beat"
  dc stop studio storefront worker beat
fi
log "PostgreSQL dump"
dc exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc --no-owner' > "$STAGE/saleor.dump"
[ -s "$STAGE/saleor.dump" ] || die "empty database dump"
log "media"
# Helper containers run as the invoking user: the staging area stays private (0700) to that user.
RUN_AS=(--user "$(id -u):$(id -g)")
docker run --rm "${RUN_AS[@]}" -v "${COMPOSE_PROJECT_NAME:-murideen}_media:/media:ro" -v "$STAGE:/out" alpine:3.22@sha256:49340b346798875b5592e5d420241f2f9cfba5f47e62ebb1446a1b34734e898f \
  tar -C /media -czf /out/media.tar.gz .
log "configuration"
tar -C "$DEPLOY_DIR" -czf "$STAGE/config.tar.gz" .env env certs cloudflared $( [ -f .release-history ] && echo .release-history ) 2>/dev/null
printf 'created=%s\nfinal=%s\nhost=%s\nstudio=%s\nstorefront=%s\n' "$STAMP" "$FINAL" "$SHOP_HOST" "${STUDIO_IMAGE:-}" "${STOREFRONT_IMAGE:-}" > "$STAGE/MANIFEST"
restic() {
  local mounts=(-v "$STAGE:/data:ro" -v "$RESTIC_PASSWORD_FILE:/run/restic-password:ro")
  local repo=$RESTIC_REPOSITORY
  if [[ "$RESTIC_REPOSITORY" == /* ]]; then mkdir -p "$RESTIC_REPOSITORY"; chmod 700 "$RESTIC_REPOSITORY"; mounts+=(-v "$RESTIC_REPOSITORY:/repo"); repo=/repo; fi
  docker run --rm "${RUN_AS[@]}" --env-file env/backup.env -e RESTIC_REPOSITORY="$repo" -e RESTIC_PASSWORD_FILE=/run/restic-password \
    -e RESTIC_HOST=murideen -e RESTIC_CACHE_DIR=/tmp/restic-cache "${mounts[@]}" "$RESTIC_IMAGE" "$@"
}
restic cat config >/dev/null 2>&1 || { log "initialising the restic repository"; restic init; }
TAGS=(--tag murideen); [ $FINAL = 1 ] && TAGS+=(--tag final)
# One tar stream per snapshot (restic reads it from stdin): portable across hosts and file systems.
restic backup --stdin-from-command --stdin-filename murideen-backup.tar "${TAGS[@]}" --quiet -- tar -C /data -cf - .
restic forget --keep-last 8 --keep-daily 14 --keep-weekly 8 --keep-monthly 12 --keep-tag final --prune --quiet
restic snapshots --latest 3 --compact
if [ $FINAL = 1 ] && [ $RESUME = 1 ]; then log "restarting"; dc up -d; fi
log "backup $STAMP done$( [ $FINAL = 1 ] && [ $RESUME = 0 ] && echo ' — applications stay STOPPED (maintenance window)')"

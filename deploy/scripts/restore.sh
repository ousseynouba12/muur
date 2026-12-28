#!/usr/bin/env bash
# Restores restic snapshots (database + media) onto THIS server, replacing its data.
#   ./scripts/restore.sh latest --yes                 newest database snapshot (scope db or full)
#                                                     + newest media snapshot (scope media or full)
#   ./scripts/restore.sh <snapshot-id> --yes          that snapshot's database; its media if it
#                                                     has them, otherwise the newest media snapshot
#   ... --media <snapshot-id|latest>                  choose the media snapshot explicitly
#   ... --with-config                                 also restores env files and certificates
#                                                     from the database snapshot
# --with-config is for disaster recovery on the same environment only; for a migration to another
# environment keep the new server's own config and run ./scripts/provision.sh base + rewrite-urls
# afterwards (docs/murideen/DEPLOYMENT.md).
. "$(dirname "$0")/lib.sh"
SNAP=${1:?usage: restore.sh <snapshot|latest> --yes [--media <snapshot|latest>] [--with-config]}; shift
YES=0; CONFIG=0; MEDIA=auto
while [ $# -gt 0 ]; do
  case $1 in
    --yes) YES=1;; --with-config) CONFIG=1;;
    --media) MEDIA=${2:?--media needs a snapshot id or latest}; shift;;
    *) die "unknown option $1";;
  esac
  shift
done
[ $YES = 1 ] || die "this replaces the database and media of this server: add --yes"
set -a; . env/backup.env; set +a
[ -r "$RESTIC_PASSWORD_FILE" ] || die "cannot read RESTIC_PASSWORD_FILE ($RESTIC_PASSWORD_FILE)"
RESTIC_IMAGE=restic/restic:0.18.1@sha256:39d9072fb5651c80d75c7a811612eb60b4c06b32ffe87c2e9f3c7222e1797e76
mkdir -p "$DEPLOY_DIR/backups"; chmod 700 "$DEPLOY_DIR/backups"
WORK="$DEPLOY_DIR/backups/restore-$(date -u +%Y%m%dT%H%M%SZ)"; mkdir -p "$WORK"; chmod 700 "$WORK"
trap 'rm -rf "$WORK"' EXIT
mounts=(-v "$RESTIC_PASSWORD_FILE:/run/restic-password:ro"); repo=$RESTIC_REPOSITORY
[[ "$RESTIC_REPOSITORY" == /* ]] && mounts+=(-v "$RESTIC_REPOSITORY:/repo:ro") && repo=/repo
fetch() { # fetch SNAPSHOT DIR [TAG...] — extracts one snapshot's tar stream into DIR
  local snap=$1 dir=$2; shift 2
  local filter=(); for t in "$@"; do filter+=(--tag "murideen,$t"); done
  [ "$snap" = latest ] || filter=()
  mkdir -p "$dir"
  docker run --rm --user "$(id -u):$(id -g)" --env-file env/backup.env -e RESTIC_REPOSITORY="$repo" -e RESTIC_PASSWORD_FILE=/run/restic-password \
    -e RESTIC_CACHE_DIR=/tmp/restic-cache "${mounts[@]}" "$RESTIC_IMAGE" --no-lock dump ${filter[@]+"${filter[@]}"} "$snap" /murideen-backup.tar > "$WORK/backup.tar"
  tar -C "$dir" -xf "$WORK/backup.tar"; rm -f "$WORK/backup.tar"
}
D="$WORK/data"
log "database snapshot: $SNAP"
fetch "$SNAP" "$D" db full
[ -s "$D/saleor.dump" ] || die "snapshot has no database dump (a media-only snapshot? give a db or full snapshot)"
cat "$D/MANIFEST"
M="$D"
if [ "$MEDIA" != auto ] || [ ! -s "$D/media.tar.gz" ]; then
  [ "$MEDIA" = auto ] && MEDIA=latest
  log "media snapshot: $MEDIA"
  M="$WORK/media"; fetch "$MEDIA" "$M" media full
  [ -s "$M/media.tar.gz" ] || die "media snapshot has no media archive"
  grep -E '^(created|scope)=' "$M/MANIFEST" | sed 's/^/media /'
fi
if [ $CONFIG = 1 ]; then log "configuration"; tar -C "$DEPLOY_DIR" -xzf "$D/config.tar.gz"; set -a; . ./.env; set +a; fi
log "stopping the applications"
dc stop nginx studio storefront api worker beat 2>/dev/null || true
dc up -d db cache; wait_healthy db
log "recreating the database"
dc exec -T db sh -c 'dropdb -U "$POSTGRES_USER" --if-exists "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'
dc exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --role="$POSTGRES_USER" --exit-on-error' < "$D/saleor.dump"
log "media"
# The archive is streamed on stdin (the restore area stays private to this user); files are
# owned by the Saleor image's `saleor` user so the API can write thumbnails.
SALEOR_UID=$(docker run --rm --entrypoint id "${SALEOR_IMAGE:-ghcr.io/saleor/saleor@sha256:e2f99fb649caea29ff5ddd718907d392a6ef221b5810c3eb25def6b3961e5150}" -u saleor)
docker run --rm -i -v "${COMPOSE_PROJECT_NAME:-murideen}_media:/media" alpine:3.22@sha256:49340b346798875b5592e5d420241f2f9cfba5f47e62ebb1446a1b34734e898f \
  sh -c "find /media -mindepth 1 -delete && tar -C /media -xzf - && chown -R $SALEOR_UID:$SALEOR_UID /media" < "$M/media.tar.gz"
log "starting"
dc run --rm migrate
dc up -d
wait_healthy api 240; wait_healthy storefront 180; wait_healthy studio 180
log "restored. Next: ./scripts/provision.sh base (URLs, webhooks, e-mail for THIS environment) and verify"

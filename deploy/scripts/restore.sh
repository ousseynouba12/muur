#!/usr/bin/env bash
# Restores a restic snapshot (database + media) onto THIS server, replacing its data.
#   ./scripts/restore.sh <snapshot-id|latest> --yes [--with-config]
# --with-config also restores env files and certificates (disaster recovery on the same
# environment only; for a migration to another environment keep the new server's own config and
# run ./scripts/provision.sh base + rewrite-urls afterwards — docs/murideen/DEPLOYMENT.md).
. "$(dirname "$0")/lib.sh"
SNAP=${1:?usage: restore.sh <snapshot|latest> --yes [--with-config]}; shift
YES=0; CONFIG=0
for a in "$@"; do case $a in --yes) YES=1;; --with-config) CONFIG=1;; *) die "unknown option $a";; esac; done
[ $YES = 1 ] || die "this replaces the database and media of this server: add --yes"
set -a; . env/backup.env; set +a
RESTIC_IMAGE=restic/restic:0.18.1@sha256:39d9072fb5651c80d75c7a811612eb60b4c06b32ffe87c2e9f3c7222e1797e76
WORK="$DEPLOY_DIR/backups/restore-$(date -u +%Y%m%dT%H%M%SZ)"; mkdir -p "$WORK"; chmod 700 "$WORK"
trap 'rm -rf "$WORK"' EXIT
mounts=(-v "$RESTIC_PASSWORD_FILE:/run/restic-password:ro"); repo=$RESTIC_REPOSITORY
[[ "$RESTIC_REPOSITORY" == /* ]] && mounts+=(-v "$RESTIC_REPOSITORY:/repo:ro") && repo=/repo
log "restoring snapshot $SNAP"
docker run --rm --user "$(id -u):$(id -g)" --env-file env/backup.env -e RESTIC_REPOSITORY="$repo" -e RESTIC_PASSWORD_FILE=/run/restic-password \
  -e RESTIC_CACHE_DIR=/tmp/restic-cache "${mounts[@]}" "$RESTIC_IMAGE" --no-lock dump "$SNAP" /murideen-backup.tar > "$WORK/backup.tar"
D="$WORK/data"; mkdir -p "$D"; tar -C "$D" -xf "$WORK/backup.tar"; rm -f "$WORK/backup.tar"
[ -s "$D/saleor.dump" ] || die "snapshot has no database dump"
cat "$D/MANIFEST"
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
  sh -c "find /media -mindepth 1 -delete && tar -C /media -xzf - && chown -R $SALEOR_UID:$SALEOR_UID /media" < "$D/media.tar.gz"
log "starting"
dc run --rm migrate
dc up -d
wait_healthy api 240; wait_healthy storefront 180; wait_healthy studio 180
log "restored. Next: ./scripts/provision.sh base (URLs, webhooks, e-mail for THIS environment) and verify"

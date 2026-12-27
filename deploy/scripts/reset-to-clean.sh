#!/usr/bin/env bash
# Azure, day 2: turns the demonstration into a CLEAN preparation store for the merchant.
# The fictional demonstration database and media are backed up, then replaced by an empty Saleor
# database; ./scripts/provision.sh base then recreates the configuration (no demonstration data).
# The merchant's real work then starts from nothing fictional, and that database is the one
# migrated to Netcup on day 6. Requires: --yes.
. "$(dirname "$0")/lib.sh"
[ "${1:-}" = --yes ] || die "this deletes the demonstration data (after a backup): add --yes"
log "backup of the demonstration first"
"$DEPLOY_DIR/scripts/backup.sh"
log "removing the demonstration database and media"
dc down
docker volume rm "${COMPOSE_PROJECT_NAME:-murideen}_pgdata" "${COMPOSE_PROJECT_NAME:-murideen}_media" "${COMPOSE_PROJECT_NAME:-murideen}_valkeydata"
dc up -d db cache; wait_healthy db; wait_healthy cache
dc run --rm migrate
log "empty Saleor ready. Next:"
echo "  1. docker compose run --rm api python manage.py createsuperuser   (the owner account)"
echo "  2. ./scripts/deploy.sh \"\$STUDIO_IMAGE\" \"\$STOREFRONT_IMAGE\""
echo "  3. ./scripts/provision.sh base --fresh-install   (no demo)"
echo "  4. put the owner's user id in env/studio.env (STUDIO_OWNER_USER_IDS) and restart Studio"

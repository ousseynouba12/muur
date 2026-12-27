#!/usr/bin/env bash
# Redeploys the release before the current one (deploy/.release-history). Saleor is pinned and the
# applications keep no database of their own, so a rollback never touches data.
. "$(dirname "$0")/lib.sh"
[ -f .release-history ] || die "no release history"
LINES=$(wc -l < .release-history | tr -d ' ')
[ "$LINES" -ge 2 ] || die "only one release recorded: nothing to roll back to"
read -r _ STUDIO_PREV STOREFRONT_PREV < <(sed -n "$((LINES-1))p" .release-history)
log "rolling back to $STUDIO_PREV / $STOREFRONT_PREV"
"$DEPLOY_DIR/scripts/deploy.sh" "$STUDIO_PREV" "$STOREFRONT_PREV"

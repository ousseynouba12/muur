#!/usr/bin/env bash
# Deploys one release: ./scripts/deploy.sh <studio-image> <storefront-image>
# (full references, e.g. ghcr.io/owner/murideen-studio:3f2a1c9). Running it is the approval.
# Order: database migrations (no-op while Saleor is pinned), Saleor, storefront, then Studio is
# STOPPED before the new one starts (never two Studio processes), then nginx and a cache purge.
. "$(dirname "$0")/lib.sh"
STUDIO_NEW=${1:?usage: deploy.sh <studio-image> <storefront-image>}
STOREFRONT_NEW=${2:?usage: deploy.sh <studio-image> <storefront-image>}
if [ "${DEPLOY_PULL:-1}" = 1 ]; then
  log "pulling images"
  docker pull -q "$STUDIO_NEW" >/dev/null || die "cannot pull $STUDIO_NEW (docker login ghcr.io?)"
  docker pull -q "$STOREFRONT_NEW" >/dev/null || die "cannot pull $STOREFRONT_NEW"
else
  # Local validation only: images built on this machine.
  docker image inspect "$STUDIO_NEW" "$STOREFRONT_NEW" >/dev/null || die "local image missing"
fi
# Release history: one line per deploy, newest last (rollback.sh reads it).
printf '%s %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$STUDIO_NEW" "$STOREFRONT_NEW" >> .release-history
python3 - "$STUDIO_NEW" "$STOREFRONT_NEW" <<'PY'
import re, sys
studio, storefront = sys.argv[1:]
s = open('.env').read()
for key, val in (('STUDIO_IMAGE', studio), ('STOREFRONT_IMAGE', storefront)):
    s = re.sub(rf'^{key}=.*$', f'{key}={val}', s, flags=re.M) if re.search(rf'^{key}=', s, re.M) else s + f'\n{key}={val}\n'
open('.env', 'w').write(s)
PY
export STUDIO_IMAGE=$STUDIO_NEW STOREFRONT_IMAGE=$STOREFRONT_NEW
log "data services"; dc up -d db cache; wait_healthy db; wait_healthy cache
log "migrations"; dc run --rm migrate
log "Saleor"; dc up -d --no-deps api worker beat; wait_healthy api 240
log "storefront"; dc up -d --no-deps storefront; wait_healthy storefront 180
log "Studio (stop, then start: no overlap)"
dc stop studio >/dev/null 2>&1 || true
dc rm -f studio >/dev/null 2>&1 || true
dc up -d --no-deps studio; wait_healthy studio 180
log "edge"; dc up -d; wait_healthy nginx 60
log "purging the storefront cache (build-time data)"
dc exec -T storefront node -e "fetch('http://127.0.0.1:3000/api/revalidate?all=1',{headers:{authorization:'Bearer '+process.env.REVALIDATE_SECRET}}).then(async r=>{console.log('purge',r.status);process.exit(r.ok?0:1)}).catch(e=>{console.error(e.message);process.exit(1)})"
"$DEPLOY_DIR/scripts/healthcheck.sh"
log "deployed: $STUDIO_NEW / $STOREFRONT_NEW"

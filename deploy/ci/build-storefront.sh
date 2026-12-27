#!/usr/bin/env bash
# Builds the storefront image for ONE environment (NEXT_PUBLIC_* are fixed at build time):
#   deploy/ci/build-storefront.sh <image-ref> <shop-host> <api-host> [--push]
# Used by .github/workflows/images.yml and for local validation. Needs Docker, OpenSSL, Node 24
# and the workspace dependencies (pnpm install) for the provisioning step.
set -euo pipefail
IMAGE=${1:?image}; SHOP_HOST=${2:?shop host}; API_HOST=${3:?api host}; PUSH=${4:-}
HERE=$(cd "$(dirname "$0")" && pwd); ROOT=$(cd "$HERE/../.." && pwd)
export WORK; WORK=$(mktemp -d); export API_HOST SHOP_HOST
DC=(docker compose -p murideen-build -f "$HERE/build-saleor.yaml")
cleanup() { "${DC[@]}" down -v --remove-orphans >/dev/null 2>&1 || true; case "$WORK" in /tmp/*|/var/folders/*|"${TMPDIR:-/nonexistent}"*) rm -rf -- "${WORK:?}";; esac; }
trap cleanup EXIT
mkdir -p "$WORK/tls"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=MURIDEEN build CA" -keyout "$WORK/ca.key" -out "$WORK/ca.pem" 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj "/CN=$API_HOST" -keyout "$WORK/tls/key.pem" -out "$WORK/tls/req.csr" 2>/dev/null
printf 'subjectAltName=DNS:%s\nextendedKeyUsage=serverAuth\n' "$API_HOST" > "$WORK/ext"
openssl x509 -req -in "$WORK/tls/req.csr" -CA "$WORK/ca.pem" -CAkey "$WORK/ca.key" -CAcreateserial -days 1 -extfile "$WORK/ext" -out "$WORK/tls/cert.pem" 2>/dev/null
cat > "$WORK/nginx.conf" <<NGINX
server {
  listen 443 ssl;
  server_name $API_HOST;
  ssl_certificate /tls/cert.pem;
  ssl_certificate_key /tls/key.pem;
  location / { proxy_pass http://api:8000; proxy_set_header Host \$host; proxy_set_header X-Forwarded-Proto https; }
}
NGINX
chmod -R a+r "$WORK"
echo "== throwaway Saleor"
"${DC[@]}" up -d --wait tls
TOKEN=$("${DC[@]}" exec -T api python manage.py create_app "build provisioning" --activate \
  $(for p in MANAGE_CHANNELS MANAGE_PRODUCTS MANAGE_PRODUCT_TYPES_AND_ATTRIBUTES MANAGE_SHIPPING MANAGE_APPS MANAGE_PLUGINS MANAGE_TAXES MANAGE_USERS MANAGE_DISCOUNTS MANAGE_ORDERS MANAGE_PAGES MANAGE_SETTINGS MANAGE_GIFT_CARD MANAGE_CHECKOUTS HANDLE_PAYMENTS; do printf -- '--permission %s ' "$p"; done) 2>/dev/null | tail -1 | grep -oE '[A-Za-z0-9]{20,}')
STAFF_PASSWORD=$(openssl rand -hex 16)
"${DC[@]}" exec -T -e STAFF_PASSWORD="$STAFF_PASSWORD" api python manage.py shell -c "
import os; from saleor.account.models import User
u = User(email='build@murideen.invalid', is_staff=True, is_superuser=True, is_active=True); u.set_password(os.environ['STAFF_PASSWORD']); u.save()" >/dev/null 2>&1
echo "== Studio GraphQL types (offline, pinned schema: provisioning loads Studio's modules)"
( cd "$ROOT/studio" && SALEOR_SCHEMA_FILE="$ROOT/schema/saleor-3.23.51.graphql" pnpm -s generate )
echo "== base configuration (channel murideen)"
( cd "$ROOT" && SALEOR_API_URL=http://127.0.0.1:18000/graphql/ SALEOR_PROVISIONING_TOKEN="$TOKEN" \
  STOREFRONT_PUBLIC_URL="https://$SHOP_HOST" SALEOR_WEBHOOK_SECRET=build SALEOR_SHIPPING_FILTER_WEBHOOK_SECRET=build \
  PROVISION_SKIP_EMAIL=1 \
  PROVISION_STAFF_EMAIL=build@murideen.invalid PROVISION_STAFF_PASSWORD="$STAFF_PASSWORD" \
  node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./provisioning/register.mjs provisioning/provision.ts base >/dev/null )
echo "== storefront image $IMAGE (${PLATFORM:-linux/amd64})"
docker build --platform "${PLATFORM:-linux/amd64}" --network host --add-host "$API_HOST:127.0.0.1" \
  --secret id=build_ca,src="$WORK/ca.pem" \
  --build-arg NEXT_PUBLIC_SALEOR_API_URL="https://$API_HOST/graphql/" \
  --build-arg NEXT_PUBLIC_STOREFRONT_URL="https://$SHOP_HOST" \
  --label org.opencontainers.image.revision="$(git -C "$ROOT" rev-parse HEAD 2>/dev/null || echo unknown)" \
  -t "$IMAGE" -f "$ROOT/Dockerfile" "$ROOT"
[ "$PUSH" = --push ] && docker push "$IMAGE"
echo "== done: $IMAGE"

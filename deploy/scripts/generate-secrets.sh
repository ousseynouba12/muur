#!/usr/bin/env bash
# Creates the server's env files from the *.example templates with fresh random secrets.
# Never overwrites an existing file. Host names come from deploy/.env (fill it first).
# Prints nothing secret; the demonstration password is read from DEMO_PASSWORD or prompted.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] || { echo "Create deploy/.env from .env.example first." >&2; exit 1; }
set -a; . ./.env; set +a
rnd() { openssl rand -hex "${1:-32}"; }
fill() { # fill TEMPLATE TARGET
  local tpl=$1 out=$2
  if [ -f "$out" ]; then echo "keep   $out (exists)"; return; fi
  cp "$tpl" "$out"; chmod 600 "$out"; echo "create $out"
}
sub() { # sub FILE KEY VALUE — replaces KEY=... (single line)
  local f=$1 k=$2 v=$3
  python3 - "$f" "$k" "$v" <<'PY'
import sys, re
f, k, v = sys.argv[1:]
s = open(f).read()
s = re.sub(rf'^{re.escape(k)}=.*$', lambda m: f'{k}={v}', s, count=1, flags=re.M)
open(f, 'w').write(s)
PY
}
PG_PASS=$(rnd 24)
if [ ! -f env/postgres.env ]; then fill env/postgres.env.example env/postgres.env; sub env/postgres.env POSTGRES_PASSWORD "$PG_PASS"; else PG_PASS=$(sed -n 's/^POSTGRES_PASSWORD=//p' env/postgres.env); fi
OFFER=$(rnd 32)
if [ ! -f env/saleor.env ]; then
  fill env/saleor.env.example env/saleor.env
  KEY=$(openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 2>/dev/null)
  python3 - env/saleor.env "$KEY" <<'PY'
import sys, re
f, key = sys.argv[1:]
s = open(f).read()
s = re.sub(r'^RSA_PRIVATE_KEY=.*$', lambda m: 'RSA_PRIVATE_KEY="' + key.strip() + '"', s, count=1, flags=re.M)
open(f, 'w').write(s)
PY
  sub env/saleor.env SECRET_KEY "$(rnd 50)"
  sub env/saleor.env DATABASE_URL "postgres://saleor:${PG_PASS}@db:5432/saleor"
  sub env/saleor.env PUBLIC_URL "https://${API_HOST}/"
  sub env/saleor.env ALLOWED_HOSTS "${API_HOST},127.0.0.1"
  sub env/saleor.env ALLOWED_CLIENT_HOSTS "${SHOP_HOST},${STUDIO_HOST}"
  if [ "${EDGE_MODE}" = cloudflare ]; then
    # Permanent: Brevo, never Mailpit (not deployed). The SMTP login and key are filled by hand.
    # Port 2525 with STARTTLS: Netcup filters outbound 25, 465 and 587.
    sub env/saleor.env DEFAULT_FROM_EMAIL "MURIDEEN <commandes@${SHOP_HOST}>"
    sub env/saleor.env EMAIL_URL "smtp://<brevo-login-url-encoded>:<brevo-smtp-key>@smtp-relay.brevo.com:2525/?tls=True"
  fi
fi
# Cloudflare: the applications reach nginx with its Cloudflare Origin CA certificate (§7).
TRUST=""; [ "${EDGE_MODE}" = cloudflare ] && TRUST=/certs/trust/extra-ca.pem
if [ ! -f env/storefront.env ]; then
  fill env/storefront.env.example env/storefront.env
  sub env/storefront.env NEXT_PUBLIC_SALEOR_API_URL "https://${API_HOST}/graphql/"
  sub env/storefront.env NEXT_PUBLIC_STOREFRONT_URL "https://${SHOP_HOST}"
  for k in ORDER_VIEW_SECRET REVALIDATE_SECRET SALEOR_WEBHOOK_SECRET SALEOR_SHIPPING_FILTER_WEBHOOK_SECRET; do sub env/storefront.env "$k" "$(rnd 32)"; done
  sub env/storefront.env MURIDEEN_OFFER_CODE_SECRET "$OFFER"
  sub env/storefront.env NODE_EXTRA_CA_CERTS "$TRUST"
else OFFER=$(sed -n 's/^MURIDEEN_OFFER_CODE_SECRET=//p' env/storefront.env); fi
if [ ! -f env/studio.env ]; then
  fill env/studio.env.example env/studio.env
  sub env/studio.env SALEOR_API_URL "https://${API_HOST}/graphql/"
  sub env/studio.env STUDIO_PUBLIC_URL "https://${STUDIO_HOST}"
  sub env/studio.env STUDIO_STOREFRONT_URL "https://${SHOP_HOST}"
  sub env/studio.env STUDIO_SESSION_SECRET "$(openssl rand -base64 48 | tr -d '\n')"
  sub env/studio.env MURIDEEN_OFFER_CODE_SECRET "$OFFER"
  sub env/studio.env NODE_EXTRA_CA_CERTS "$TRUST"
fi
if [ ! -f env/nginx.env ]; then
  fill env/nginx.env.example env/nginx.env
  # Gate cookie domain (Azure/local): the part after "shop.". Unused with Cloudflare (no gate).
  if [ "${EDGE_MODE}" = cloudflare ]; then sub env/nginx.env COOKIE_DOMAIN unused.invalid; else sub env/nginx.env COOKIE_DOMAIN "${SHOP_HOST#*.}"; fi
  sub env/nginx.env DEMO_ACCESS_TOKEN "$(rnd 32)"
fi
if [ "${EDGE_MODE}" != cloudflare ] && [ ! -f certs/tls/demo.htpasswd ]; then
  if [ -z "${DEMO_PASSWORD:-}" ]; then read -r -s -p "Demonstration password (shared with the merchant): " DEMO_PASSWORD; echo; fi
  [ ${#DEMO_PASSWORD} -ge 12 ] || { echo "Use at least 12 characters." >&2; exit 1; }
  printf 'murideen:%s\n' "$(openssl passwd -apr1 "$DEMO_PASSWORD")" > certs/tls/demo.htpasswd
  # Readable by nginx's worker inside the container (group 101), not by other users of the host.
  chmod 640 certs/tls/demo.htpasswd; chgrp 101 certs/tls/demo.htpasswd 2>/dev/null || sudo chgrp 101 certs/tls/demo.htpasswd
  echo "create certs/tls/demo.htpasswd (user: murideen)"
fi
echo "Done. Still to fill by hand: STUDIO_OWNER_USER_IDS and STUDIO_PAYMENT_GROUP_IDS (after provisioning)."
if [ "${EDGE_MODE}" = cloudflare ]; then
  echo "Cloudflare: also fill EMAIL_URL in env/saleor.env (Brevo SMTP login, with @ written %40, and key),"
  echo "  then env/provisioning.env (Brevo) and env/backup.env (R2), and add the Origin CA files (§7)."
fi

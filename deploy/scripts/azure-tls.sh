#!/usr/bin/env bash
# Azure demonstration: obtains one Let's Encrypt certificate (cert name "murideen") covering every
# sslip.io host name. Run once after the first `docker compose up`; certbot renews it afterwards.
# Running it means accepting the Let's Encrypt Subscriber Agreement (no e-mail is registered).
# --dry-run: the same challenge flow against Let's Encrypt's staging server (no certificate is
# saved, no production quota used). Run it first: sslip.io is not on the Public Suffix List.
. "$(dirname "$0")/lib.sh"
[ "$EDGE_MODE" = azure ] || die "azure-tls.sh is for EDGE_MODE=azure only."
DRY=(); [ "${1:-}" = --dry-run ] && DRY=(--dry-run)
LIVE=/etc/letsencrypt/live/murideen
if ! dc run --rm --no-deps --entrypoint sh certbot -c "test -s $LIVE/fullchain.pem"; then
  log "temporary self-signed certificate so nginx can start"
  dc run --rm --no-deps --entrypoint sh certbot -c "mkdir -p $LIVE && openssl req -x509 -nodes -newkey rsa:2048 -days 1 -subj /CN=bootstrap -keyout $LIVE/privkey.pem -out $LIVE/fullchain.pem 2>/dev/null || (apk add --no-cache openssl >/dev/null && openssl req -x509 -nodes -newkey rsa:2048 -days 1 -subj /CN=bootstrap -keyout $LIVE/privkey.pem -out $LIVE/fullchain.pem)"
  dc up -d nginx
  wait_healthy nginx 60
  dc run --rm --no-deps --entrypoint sh certbot -c "rm -rf /etc/letsencrypt/live/murideen /etc/letsencrypt/archive/murideen /etc/letsencrypt/renewal/murideen.conf"
fi
DOMAINS=(-d "$SHOP_HOST" -d "$STUDIO_HOST" -d "$API_HOST")
[[ ",${COMPOSE_PROFILES:-}," == *",testing,"* ]] && DOMAINS+=(-d "$MAIL_HOST")
[[ ",${COMPOSE_PROFILES:-}," == *",admin,"* ]] && DOMAINS+=(-d "$DASHBOARD_HOST")
# --entrypoint certbot: the service's own entrypoint is the renewal loop.
dc run --rm --no-deps --entrypoint certbot certbot certonly --webroot -w /var/www/acme --cert-name murideen \
  "${DOMAINS[@]}" --agree-tos --register-unsafely-without-email --non-interactive --keep-until-expiring --expand "${DRY[@]}"
[ ${#DRY[@]} -gt 0 ] && { log "dry run passed (staging): run again without --dry-run"; exit 0; }
dc exec nginx nginx -s reload
log "certificate installed; certbot renews it automatically"

#!/usr/bin/env bash
# Provisions (or re-checks) the MURIDEEN channel on this server — idempotent, non-destructive.
#   ./scripts/provision.sh base [--fresh-install]   structural configuration + initial defaults
#   ./scripts/provision.sh demo                     fictional demonstration data (Azure, day 1)
#   ./scripts/provision.sh verify                   read-only verification report
# A temporary Saleor app token is created for the run and deleted at the end. The owner's staff
# sign-in (needed by Saleor for staff groups, apps and webhooks) is asked for and never stored.
. "$(dirname "$0")/lib.sh"
CMD=${1:-verify}; shift || true
[ -n "${TOOLS_IMAGE:-}" ] || die "set TOOLS_IMAGE in deploy/.env (ghcr.io/<owner>/murideen-tools:<sha>)"
[ -f env/provisioning.env ] || die "env/provisioning.env is missing (copy env/provisioning.env.example)"
SHOP_URL="https://${SHOP_HOST}"
WH=$(env_value env/storefront.env SALEOR_WEBHOOK_SECRET)
WF=$(env_value env/storefront.env SALEOR_SHIPPING_FILTER_WEBHOOK_SECRET)
[ -n "$WH" ] && [ -n "$WF" ] || die "webhook secrets missing in env/storefront.env"
if [ "$CMD" != verify ] && [ -z "${PROVISION_STAFF_EMAIL:-}" ]; then
  read -r -p "Owner staff e-mail: " PROVISION_STAFF_EMAIL
  read -r -s -p "Owner staff password: " PROVISION_STAFF_PASSWORD; echo
fi
if grep -q '^SMTP_HOST=smtp-relay.brevo.com' env/provisioning.env && [ -z "${SMTP_PASSWORD:-}" ] && [ "$CMD" = base ]; then
  read -r -s -p "Brevo SMTP key (Enter to keep the current one): " SMTP_PASSWORD; echo
fi
PERMS=(MANAGE_CHANNELS MANAGE_PRODUCTS MANAGE_PRODUCT_TYPES_AND_ATTRIBUTES MANAGE_SHIPPING MANAGE_APPS MANAGE_STAFF
       MANAGE_PLUGINS MANAGE_TAXES MANAGE_USERS MANAGE_DISCOUNTS MANAGE_ORDERS MANAGE_PAGES
       MANAGE_SETTINGS MANAGE_GIFT_CARD MANAGE_CHECKOUTS HANDLE_PAYMENTS)
ARGS=(); for p in "${PERMS[@]}"; do ARGS+=(--permission "$p"); done
log "temporary provisioning app"
TOKEN=$(dc exec -T api python manage.py create_app "MURIDEEN provisioning (temporary)" --activate "${ARGS[@]}" 2>/dev/null | tail -1 | grep -oE '[A-Za-z0-9]{20,}' || true)
[ -n "$TOKEN" ] || die "could not create the provisioning app"
TRUST=""; [ -s certs/trust/extra-ca.pem ] && TRUST=/certs/trust/extra-ca.pem
PROV_ENV=(); while IFS= read -r line; do
  [[ -z "$line" || "$line" == \#* ]] && continue; PROV_ENV+=(-e "$line")
done < env/provisioning.env
set +e
dc --profile tools run --rm --no-deps \
  "${PROV_ENV[@]}" \
  -e SALEOR_API_URL="https://${API_HOST}/graphql/" -e SALEOR_PROVISIONING_TOKEN="$TOKEN" \
  -e STOREFRONT_PUBLIC_URL="$SHOP_URL" -e STUDIO_PUBLIC_URL="https://${STUDIO_HOST}" \
  -e SALEOR_WEBHOOK_SECRET="$WH" -e SALEOR_SHIPPING_FILTER_WEBHOOK_SECRET="$WF" \
  -e PROVISION_STAFF_EMAIL="${PROVISION_STAFF_EMAIL:-}" -e PROVISION_STAFF_PASSWORD="${PROVISION_STAFF_PASSWORD:-}" \
  -e SMTP_PASSWORD="${SMTP_PASSWORD:-}" -e PROVISION_DELETE_APP=1 -e NODE_EXTRA_CA_CERTS="$TRUST" \
  tools "$CMD" "$@"
RC=$?
set -e
if [ "$CMD" = verify ] || [ -z "${PROVISION_STAFF_EMAIL:-}" ]; then
  # Without the staff sign-in the app cannot delete itself: deactivate every provisioning app.
  dc exec -T api python manage.py shell -c "from saleor.app.models import App; print(App.objects.filter(name='MURIDEEN provisioning (temporary)').delete())" >/dev/null 2>&1 || true
fi
exit $RC

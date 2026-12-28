#!/usr/bin/env bash
# Container health summary, then an HTTPS request to each host from inside the storefront
# container: this exercises the real internal path (host names resolved to nginx, TLS verified
# against the trusted CAs, nginx routing to each application).
. "$(dirname "$0")/lib.sh"
dc ps --format 'table {{.Service}}\t{{.Status}}'
fail=0
check() { # check URL EXPECTED-CODES
  local code
  code=$(dc exec -T storefront node -e "fetch(process.argv[1],{redirect:'manual',signal:AbortSignal.timeout(15000)}).then(r=>console.log(r.status)).catch(e=>console.log('ERR '+(e.cause?.code||e.message)))" "$1" 2>/dev/null | tail -1)
  if [[ " $2 " == *" ${code:-none} "* ]]; then echo "ok    $1 -> $code"; else echo "FAIL  $1 -> ${code:-none} (expected $2)"; fail=1; fi
}
check "https://$API_HOST/health/" "200"
check "https://$SHOP_HOST/robots.txt" "200"
if [ "${EDGE_MODE:-}" = cloudflare ]; then
  # Studio is accepted only from cloudflared's network (Cloudflare Access): refused from here,
  # which proves the restriction; the application itself is checked directly.
  check "https://$STUDIO_HOST/connexion" "403"
  check "http://studio:3001/connexion" "200"
else
  check "https://$STUDIO_HOST/connexion" "200"
fi
exit $fail

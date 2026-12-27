#!/usr/bin/env bash
# LOCAL VALIDATION ONLY: a throwaway CA and a certificate for the local host names
# (*.murideen.localhost), plus the trust bundles the containers use. Never on a server.
. "$(dirname "$0")/lib.sh"
[ "$EDGE_MODE" = local ] || die "local-ca.sh is for EDGE_MODE=local only."
mkdir -p certs/tls certs/trust
if [ ! -f certs/tls/local-ca.key ]; then
  openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj "/CN=MURIDEEN local validation CA" \
    -keyout certs/tls/local-ca.key -out certs/trust/extra-ca.pem 2>/dev/null
fi
cat > certs/tls/local.ext <<EXT
subjectAltName=DNS:${SHOP_HOST},DNS:${STUDIO_HOST},DNS:${API_HOST},DNS:${MAIL_HOST},DNS:${DASHBOARD_HOST}
extendedKeyUsage=serverAuth
EXT
openssl req -newkey rsa:2048 -nodes -subj "/CN=${SHOP_HOST}" -keyout certs/tls/local.key -out certs/tls/local.csr 2>/dev/null
openssl x509 -req -in certs/tls/local.csr -CA certs/trust/extra-ca.pem -CAkey certs/tls/local-ca.key \
  -CAcreateserial -days 30 -extfile certs/tls/local.ext -out certs/tls/local.pem 2>/dev/null
# Saleor (requests) replaces its CA list with REQUESTS_CA_BUNDLE: public roots + the local CA.
docker run --rm --entrypoint python "${SALEOR_IMAGE:-ghcr.io/saleor/saleor@sha256:e2f99fb649caea29ff5ddd718907d392a6ef221b5810c3eb25def6b3961e5150}" \
  -c "import certifi; print(open(certifi.where()).read())" > certs/trust/saleor-ca-bundle.pem
cat certs/trust/extra-ca.pem >> certs/trust/saleor-ca-bundle.pem
chmod 644 certs/tls/local.pem certs/trust/*.pem; chmod 640 certs/tls/local.key
log "local CA and certificate written (valid 30 days)"

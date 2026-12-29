#!/usr/bin/env bash
# Isolated restore test (monthly, run by hand; never scheduled): restores the newest database and
# media snapshots from the backup repository into a SEPARATE, throwaway Compose project, compares
# it with the live system, then deletes everything it created.
#   ./scripts/restore-test.sh
#
# Isolation from production:
# - its own Compose project (`murideen-rt`), PostgreSQL container, volumes and network;
# - the network is internal: no route to the internet, no published port;
# - the live database, media volume and env files are only READ (row counts, file counts,
#   checksums); restore.sh, which replaces this server's data, is never called;
# - the Saleor read-back runs with throwaway secrets, not the live env files.
# Prints no secret: counts, checksums comparisons and settings without credentials only.
# Fails on a failed restore or read-back, differing table lists, or more media than live; row-count
# differences from activity since the snapshot are listed for review. docs/murideen/DEPLOYMENT.md §10.
. "$(dirname "$0")/lib.sh"
RT_PROJECT=murideen-rt
[ "$RT_PROJECT" != "${COMPOSE_PROJECT_NAME:-murideen}" ] || die "the test project must differ from the live project"
[ -f env/backup.env ] || die "env/backup.env is missing"
set -a; . env/backup.env; set +a
[ -r "$RESTIC_PASSWORD_FILE" ] || die "cannot read RESTIC_PASSWORD_FILE"
RESTIC_IMAGE=restic/restic:0.18.1@sha256:39d9072fb5651c80d75c7a811612eb60b4c06b32ffe87c2e9f3c7222e1797e76
PG_IMAGE=postgres:15-alpine@sha256:9b8a3e9df409af98166c2faa940273f65a7a09fe4d5639c12027106aaaf3f8c1
ALPINE=alpine:3.22@sha256:49340b346798875b5592e5d420241f2f9cfba5f47e62ebb1446a1b34734e898f
SALEOR=${SALEOR_IMAGE:-ghcr.io/saleor/saleor@sha256:e2f99fb649caea29ff5ddd718907d392a6ef221b5810c3eb25def6b3961e5150}
LIVE_MEDIA="${COMPOSE_PROJECT_NAME:-murideen}_media"
RT=$(mktemp -d "${TMPDIR:-/tmp}/murideen-rt.XXXXXX"); chmod 700 "$RT"
# Always the test project's own file, whatever COMPOSE_FILE deploy/.env exports.
rtc() { docker compose -p "$RT_PROJECT" -f "$RT/compose.yaml" --project-directory "$RT" "$@"; }
cleanup() {
  rtc down -v --remove-orphans >/dev/null 2>&1 || true
  docker volume rm -f "${RT_PROJECT}_rtmedia" >/dev/null 2>&1 || true
  rm -rf "$RT"
  log "cleanup: test containers $(docker ps -aq --filter "label=com.docker.compose.project=$RT_PROJECT" | wc -l), volumes $(docker volume ls -q | grep -c "^${RT_PROJECT}_" || true)"
}
trap cleanup EXIT
if docker ps -aq --filter "label=com.docker.compose.project=$RT_PROJECT" | grep -q .; then
  die "a previous test project is still present: docker compose -p $RT_PROJECT down -v"
fi
START=$(date +%s); FAIL=0
fetch() { # fetch DIR TAG... — newest snapshot of those scopes, same selection and stream as restore.sh
  local dir=$1; shift; local filter=(); for t in "$@"; do filter+=(--tag "murideen,$t"); done
  local mounts=(-v "$RESTIC_PASSWORD_FILE:/run/p:ro"); local repo=$RESTIC_REPOSITORY
  [[ "$RESTIC_REPOSITORY" == /* ]] && mounts+=(-v "$RESTIC_REPOSITORY:/repo:ro") && repo=/repo
  mkdir -p "$dir"
  docker run --rm --user "$(id -u):$(id -g)" --env-file env/backup.env -e RESTIC_REPOSITORY="$repo" -e RESTIC_PASSWORD_FILE=/run/p \
    -e RESTIC_CACHE_DIR=/tmp/c "${mounts[@]}" "$RESTIC_IMAGE" --no-lock dump "${filter[@]}" latest /murideen-backup.tar | tar -C "$dir" -xf -
}
log "fetching the newest database (db|full) and media (media|full) snapshots"
fetch "$RT/db" db full; fetch "$RT/media" media full
[ -s "$RT/db/saleor.dump" ] || die "no database dump in the snapshot"
[ -s "$RT/media/media.tar.gz" ] || die "no media archive in the snapshot"
echo "  database snapshot: $(grep -E '^(created|scope)=' "$RT/db/MANIFEST" | tr '\n' ' ')"
echo "  media snapshot:    $(grep -E '^(created|scope)=' "$RT/media/MANIFEST" | tr '\n' ' ')"

log "isolated PostgreSQL (project $RT_PROJECT, internal network, no ports)"
cat > "$RT/compose.yaml" <<EOF
services:
  db:
    image: $PG_IMAGE
    environment: { POSTGRES_USER: saleor, POSTGRES_DB: saleor, POSTGRES_PASSWORD: "$(openssl rand -hex 16)" }
    networks: [rt]
    volumes: [rtdata:/var/lib/postgresql/data]
networks:
  rt: { internal: true }
volumes:
  rtdata: {}
EOF
chmod 600 "$RT/compose.yaml"
rtc up -d --quiet-pull db >/dev/null 2>&1 || die "cannot start the test database"
[ "$(docker network inspect -f '{{.Internal}}' "${RT_PROJECT}_rt")" = true ] || die "the test network is not internal"
[ -z "$(docker ps --filter "label=com.docker.compose.project=$RT_PROJECT" --format '{{.Ports}}' | grep -E '0\.0\.0\.0|::')" ] || die "the test project publishes a port"
for _ in $(seq 90); do rtc exec -T db pg_isready -h 127.0.0.1 -U saleor -q && break; sleep 1; done
rtc exec -T db sh -c 'pg_restore -U saleor -d saleor --no-owner --role=saleor --exit-on-error' < "$RT/db/saleor.dump" || die "pg_restore failed"
echo "  pg_restore: ok"

log "media into an isolated volume"
R_MEDIA=$(docker run --rm -i --network none -v "${RT_PROJECT}_rtmedia:/media" "$ALPINE" sh -c 'tar -C /media -xzf - && find /media -type f | wc -l' < "$RT/media/media.tar.gz")
L_MEDIA=$(docker run --rm --network none -v "$LIVE_MEDIA:/media:ro" "$ALPINE" sh -c 'find /media -type f | wc -l')
echo "  media files: live $L_MEDIA | restored $R_MEDIA"
# The media snapshot is daily: new uploads since then are expected, a restore with MORE files is not.
[ "$R_MEDIA" -le "$L_MEDIA" ] || FAIL=1

log "row counts: every table, live vs restored"
COUNT_SQL="select table_name || ' ' || (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by 1"
dc exec -T db sh -c "psql -qtA -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -c \"$COUNT_SQL\"" > "$RT/live.txt"
rtc exec -T db psql -qtA -U saleor -d saleor -c "$COUNT_SQL" > "$RT/restored.txt"
echo "  tables: live $(wc -l < "$RT/live.txt") | restored $(wc -l < "$RT/restored.txt"); rows: live $(awk '{s+=$2} END{print s}' "$RT/live.txt") | restored $(awk '{s+=$2} END{print s}' "$RT/restored.txt")"
if diff -q "$RT/live.txt" "$RT/restored.txt" >/dev/null; then echo "  every table identical in row count"
else
  # Activity since the backup (orders, sessions, scheduled tasks) changes some counts: listed, then judged by hand.
  echo "  tables that differ (live -> restored; activity since the snapshot is expected):"
  join -a1 -a2 -e missing -o 0,1.2,2.2 <(LC_ALL=C sort "$RT/live.txt") <(LC_ALL=C sort "$RT/restored.txt") | awk '$2!=$3{print "    "$1": "$2" -> "$3}'
  cmp -s <(cut -d' ' -f1 "$RT/live.txt") <(cut -d' ' -f1 "$RT/restored.txt") || { echo "  the table lists differ"; FAIL=1; }
fi

log "Saleor reads the restored database (internal network, throwaway secrets)"
cat > "$RT/probe.py" <<'PY'
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from saleor.account.models import Group, User
from saleor.app.models import App
from saleor.channel.models import Channel
from saleor.plugins.models import EmailTemplate, PluginConfiguration
from saleor.webhook.models import Webhook
ex = MigrationExecutor(connection)
print("  unapplied migrations:", len(ex.migration_plan(ex.loader.graph.leaf_nodes())))
print("  users:", User.objects.count(), "| superusers:", User.objects.filter(is_superuser=True).count(), "| staff groups:", Group.objects.count())
print("  channels:", list(Channel.objects.values_list("slug", "is_active")))
print("  apps:", list(App.objects.values_list("name", flat=True)), "| webhooks:", Webhook.objects.count())
pc = PluginConfiguration.objects.filter(identifier="mirumee.notifications.user_email", channel__slug="murideen").first()
cfg = {c["name"]: c["value"] for c in (pc.configuration if pc else [])}
print("  e-mail plugin active:", bool(pc and pc.active), "| host:", cfg.get("host"), "| port:", cfg.get("port"), "| TLS:", cfg.get("use_tls"),
      "| SMTP key stored:", bool(cfg.get("password")), "| templates:", EmailTemplate.objects.filter(plugin_configuration=pc).count() if pc else 0)
PY
RTPG=$(rtc exec -T db printenv POSTGRES_PASSWORD | tr -d '\r\n')
docker run --rm --network "${RT_PROJECT}_rt" -e DEBUG=False -e SECRET_KEY="$(openssl rand -hex 32)" \
  -e RSA_PRIVATE_KEY="$(openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 2>/dev/null)" \
  -e ALLOWED_HOSTS=localhost -e ALLOWED_CLIENT_HOSTS=localhost -e PUBLIC_URL=https://localhost/ \
  -e DATABASE_URL="postgres://saleor:${RTPG}@db:5432/saleor" -e CACHE_URL=locmem:// -e CELERY_BROKER_URL=memory:// \
  -v "$RT/probe.py:/tmp/probe.py:ro" --entrypoint python "$SALEOR" \
  manage.py shell -c "exec(open('/tmp/probe.py').read())" 2>"$RT/probe.err" | grep -E '^  ' || { echo "  Saleor could not read the restored database"; FAIL=1; }
unset RTPG

log "configuration in the snapshot vs this server (checksums only)"
mkdir "$RT/cfg"; tar -C "$RT/cfg" -xzf "$RT/db/config.tar.gz"
same=0; changed=0; missing=0
while IFS= read -r f; do
  if [ ! -e "$DEPLOY_DIR/$f" ]; then missing=$((missing+1)); echo "  not on this server: $f"
  elif cmp -s "$RT/cfg/$f" "$DEPLOY_DIR/$f"; then same=$((same+1)); else changed=$((changed+1)); echo "  changed since the snapshot: $f"; fi
done < <(cd "$RT/cfg" && find . -type f | sed 's#^\./##' | sort)
echo "  configuration files: identical $same | changed $changed | missing $missing"

log "restore test took $(( $(date +%s) - START )) s — $( [ $FAIL = 0 ] && echo PASSED || echo 'FAILED (see above)')"
exit $FAIL

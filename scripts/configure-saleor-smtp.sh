#!/usr/bin/env bash
# Configure Brevo SMTP on Saleor's built-in "User emails" plugin (LOCAL Saleor, Docker).
#
#   bash scripts/configure-saleor-smtp.sh                 # interactive: Brevo SMTP
#   bash scripts/configure-saleor-smtp.sh --mailpit       # switch back to local Mailpit
#
# - Run it yourself in a terminal: it prompts for the SMTP login, the verified sender
#   address and the SMTP key (hidden input). Nothing is passed on a command line or in an
#   environment variable, and the key is never printed, logged or written to a file.
# - Uses Saleor's own save path (PluginsManager.save_plugin_configuration — what the
#   GraphQL pluginUpdate mutation calls). Saleor validates the settings by logging in to the
#   SMTP server BEFORE saving (no e-mail is sent); a refused login changes nothing.
# - Only SMTP fields are written. The e-mail templates, subjects, webhooks and apps are left
#   untouched; the script checks the templates are byte-identical afterwards.
# - Backs up the current configuration first (password redacted) to
#   ~/.murideen/saleor-email-backups/ (mode 600, outside every Git repository).
#
# Env overrides: SALEOR_PLATFORM_DIR (default ../saleor-platform), SALEOR_CHANNEL
# (default default-channel).
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLATFORM_DIR="${SALEOR_PLATFORM_DIR:-$SCRIPT_DIR/../../saleor-platform}"
CHANNEL="${SALEOR_CHANNEL:-default-channel}"
BACKUP_DIR="$HOME/.murideen/saleor-email-backups"
MODE="brevo"
[[ "${1:-}" == "--mailpit" ]] && MODE="mailpit"

if [[ ! -f "$PLATFORM_DIR/docker-compose.yml" ]]; then
	echo "Saleor platform not found at $PLATFORM_DIR (set SALEOR_PLATFORM_DIR)." >&2
	exit 1
fi
if [[ ! "$CHANNEL" =~ ^[a-z0-9-]+$ ]]; then
	echo "Invalid channel slug." >&2
	exit 1
fi

SMTP_LOGIN=""
SENDER=""
SMTP_KEY=""
if [[ "$MODE" == "brevo" ]]; then
	echo "Brevo SMTP for Saleor channel \"$CHANNEL\" (host smtp-relay.brevo.com:2525, STARTTLS, SSL off, sender name MURIDEEN)."
	read -r -p "Brevo SMTP login (Brevo → SMTP & API → SMTP): " SMTP_LOGIN
	read -r -p "Verified sender address: " SENDER
	read -r -s -p "Brevo SMTP key (hidden): " SMTP_KEY
	echo
	if [[ -z "$SMTP_LOGIN" || -z "$SMTP_KEY" ]]; then
		echo "SMTP login and key are required." >&2
		exit 1
	fi
	if [[ ! "$SENDER" =~ ^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$ ]]; then
		echo "Sender address looks invalid." >&2
		exit 1
	fi
fi

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
BACKUP_FILE="$BACKUP_DIR/$(date +%Y%m%d-%H%M%S)-user-email-$CHANNEL.json"

# Python run inside the Saleor API container. Inputs arrive on stdin (one per line) — never
# in argv or the environment. Output lines are prefixed; the key is never printed.
read -r -d '' PY <<'PYEOF' || true
import hashlib, json, sys
from django.core.exceptions import ValidationError
from saleor.plugins.manager import get_plugins_manager
from saleor.plugins.models import PluginConfiguration

PLUGIN_ID = "mirumee.notifications.user_email"
mode, channel, login, sender, key = (sys.stdin.read().split("\n") + [""] * 5)[:5]

def snapshot():
    pc = PluginConfiguration.objects.get(identifier=PLUGIN_ID, channel__slug=channel)
    templates = {t.name: t.value for t in pc.email_templates.all()}
    digest = hashlib.sha256(json.dumps(templates, sort_keys=True).encode()).hexdigest()
    config = [dict(item) for item in pc.configuration]
    for item in config:
        if item.get("name") == "password":
            item["value"] = "<redacted>" if item.get("value") else ""
    return pc, templates, digest, config

pc, templates, before, config = snapshot()
print("BACKUP " + json.dumps({"plugin": PLUGIN_ID, "channel": channel, "active": pc.active,
    "configuration": config, "templates": templates}))

if mode == "mailpit":
    fields = {"host": "mailpit", "port": "1025", "username": "", "password": "",
              "use_tls": False, "use_ssl": False}
    # An empty string is ignored by Saleor's merge; clear credentials explicitly.
    for item in pc.configuration:
        if item["name"] in ("username", "password"):
            item["value"] = ""
    pc.save(update_fields=["configuration"])
    fields = {k: v for k, v in fields.items() if k not in ("username", "password")}
else:
    fields = {"host": "smtp-relay.brevo.com", "port": "2525", "username": login.strip(),
              "password": key, "use_tls": True, "use_ssl": False,
              "sender_name": "MURIDEEN", "sender_address": sender.strip()}

manager = get_plugins_manager(allow_replica=False)
try:
    manager.save_plugin_configuration(PLUGIN_ID, channel, {
        "active": True,
        "configuration": [{"name": k, "value": v} for k, v in fields.items()],
    })
except ValidationError as error:
    messages = []
    for field, errs in getattr(error, "message_dict", {"": error.messages}).items():
        messages.append(f"{field}: {'; '.join(errs)}".replace(key, "***") if key else f"{field}: {'; '.join(errs)}")
    print("ERROR Saleor refused the settings (nothing saved): " + " | ".join(messages))
    sys.exit(0)

pc, _, after, config = snapshot()
values = {item["name"]: item.get("value") for item in config}
print("OK " + json.dumps({
    "active": pc.active, "host": values.get("host"), "port": values.get("port"),
    "username": values.get("username"), "password": "set" if values.get("password") else "empty",
    "use_tls": values.get("use_tls"), "use_ssl": values.get("use_ssl"),
    "sender_name": values.get("sender_name"), "sender_address": values.get("sender_address"),
    "templates_unchanged": before == after, "template_count": len(templates),
}))
PYEOF

OUTPUT="$(
	cd "$PLATFORM_DIR" &&
		printf '%s\n%s\n%s\n%s\n%s' "$MODE" "$CHANNEL" "$SMTP_LOGIN" "$SENDER" "$SMTP_KEY" |
		docker compose exec -T api python manage.py shell -c "$PY" 2>/dev/null
)" || {
	SMTP_KEY=""
	echo "Could not run the configuration inside the Saleor API container (is it running?)." >&2
	exit 1
}
SMTP_KEY=""

BACKUP_LINE="$(printf '%s\n' "$OUTPUT" | grep '^BACKUP ' || true)"
if [[ -z "$BACKUP_LINE" ]]; then
	echo "No backup produced — aborting report. Nothing to show." >&2
	exit 1
fi
printf '%s\n' "${BACKUP_LINE#BACKUP }" >"$BACKUP_FILE"
chmod 600 "$BACKUP_FILE"
echo "Backup (password redacted): $BACKUP_FILE"

if printf '%s\n' "$OUTPUT" | grep -q '^ERROR '; then
	printf '%s\n' "$OUTPUT" | grep '^ERROR ' | sed 's/^ERROR //' >&2
	exit 1
fi
RESULT="$(printf '%s\n' "$OUTPUT" | grep '^OK ' | sed 's/^OK //')"
if [[ -z "$RESULT" ]]; then
	echo "Saleor did not confirm the change." >&2
	exit 1
fi
echo "Saved through Saleor (SMTP login validated by Saleor before saving):"
printf '%s\n' "$RESULT" | python3 -I -c 'import json,sys; [print(f"  {k}: {v}") for k, v in json.load(sys.stdin).items()]'

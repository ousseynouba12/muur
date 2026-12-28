#!/usr/bin/env bash
# Installs the scheduled backups as systemd timers, run as the invoking user (never root):
#   database  every 6 hours (00:15, 06:15, 12:15, 18:15 UTC)   ./scripts/backup.sh --scope db
#   media     daily (03:45 UTC)                                 ./scripts/backup.sh --scope media
# Missed runs (server off) start at the next boot. Re-running this script updates the units.
#   ./scripts/install-backup-timers.sh            install and enable
#   ./scripts/install-backup-timers.sh --remove   disable and remove
# Status: systemctl list-timers 'murideen-backup*'; logs: journalctl -u 'murideen-backup@*'
. "$(dirname "$0")/lib.sh"
[ "$(id -u)" != 0 ] || die "run as the administration user (it needs Docker and env/backup.env), not root"
U=/etc/systemd/system
if [ "${1:-}" = --remove ]; then
  sudo systemctl disable --now murideen-backup-db.timer murideen-backup-media.timer 2>/dev/null || true
  sudo rm -f "$U/murideen-backup@.service" "$U/murideen-backup-db.timer" "$U/murideen-backup-media.timer"
  sudo systemctl daemon-reload; log "backup timers removed"; exit 0
fi
[ -f env/backup.env ] || die "env/backup.env is missing (copy env/backup.env.example)"
sudo tee "$U/murideen-backup@.service" >/dev/null <<UNIT
[Unit]
Description=MURIDEEN encrypted backup (%i)
Requires=docker.service
After=docker.service network-online.target
Wants=network-online.target

[Service]
Type=oneshot
User=$(id -un)
Group=$(id -gn)
WorkingDirectory=$DEPLOY_DIR
ExecStart=$DEPLOY_DIR/scripts/backup.sh --scope %i
Nice=10
IOSchedulingClass=best-effort
IOSchedulingPriority=7
TimeoutStartSec=3h
UNIT
timer() { # timer NAME SCOPE CALENDAR
  sudo tee "$U/murideen-backup-$1.timer" >/dev/null <<UNIT
[Unit]
Description=MURIDEEN $1 backup schedule

[Timer]
OnCalendar=$3
Persistent=true
RandomizedDelaySec=5min
Unit=murideen-backup@$2.service

[Install]
WantedBy=timers.target
UNIT
}
timer db db "*-*-* 00,06,12,18:15:00 UTC"
timer media media "*-*-* 03:45:00 UTC"
sudo systemd-analyze verify "$U/murideen-backup@db.service" "$U/murideen-backup-db.timer" "$U/murideen-backup-media.timer" 2>&1 | grep -v '^$' || true
sudo systemctl daemon-reload
sudo systemctl enable --now murideen-backup-db.timer murideen-backup-media.timer
systemctl list-timers 'murideen-backup*' --no-pager

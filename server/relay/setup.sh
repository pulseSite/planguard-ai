#!/bin/bash
# PlanGuard relay install (Ubuntu). Run as root:  curl -fsSL https://app.xn--6dbgmqb6d.xn--4dbrk0ce/relay/setup.sh | bash
set -euo pipefail
BASE="https://app.xn--6dbgmqb6d.xn--4dbrk0ce"
echo "== Installing Node.js =="
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 18 ]; then
  apt-get update -qq && apt-get install -y -qq nodejs curl openssl >/dev/null
fi
node -v
id planguard >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin planguard
mkdir -p /opt/planguard-relay
curl -fsSL "$BASE/relay/complot-relay.mjs" -o /opt/planguard-relay/complot-relay.mjs
NEW_TOKEN=0
if [ ! -f /etc/planguard-relay.env ]; then
  NEW_TOKEN=1
  umask 077
  printf 'PLANGUARD_URL=%s\nRELAY_TOKEN=%s\n' "$BASE" "$(openssl rand -hex 32)" > /etc/planguard-relay.env
  chown planguard /etc/planguard-relay.env
fi
cat > /etc/systemd/system/planguard-relay.service <<UNIT
[Unit]
Description=PlanGuard relay: local committees' notices
After=network-online.target
[Service]
Type=oneshot
User=planguard
EnvironmentFile=/etc/planguard-relay.env
ExecStart=/usr/bin/env node /opt/planguard-relay/complot-relay.mjs
UNIT
cat > /etc/systemd/system/planguard-relay.timer <<UNIT
[Unit]
Description=PlanGuard relay: ask for work every 15 minutes
[Timer]
OnCalendar=*:0/15
Persistent=true
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now planguard-relay.timer >/dev/null
echo "== Checking that the committees service answers from this server =="
sudo -u planguard node /opt/planguard-relay/complot-relay.mjs --check || true
if [ "$NEW_TOKEN" = 1 ]; then
  echo
  echo "== Last step: copy this value into Railway as the variable RELAY_TOKEN (do not send it in chat) =="
  grep RELAY_TOKEN /etc/planguard-relay.env | cut -d= -f2
else
  echo "(Existing RELAY_TOKEN kept; nothing to change in Railway.)"
fi
echo "== Starting a run now (PlanGuard decides whether there is work) =="
systemctl start --no-block planguard-relay
echo "Runs every 15 minutes; reads committees once a day from 06:30 or when asked in the app. Logs: journalctl -u planguard-relay -n 40 --no-pager"

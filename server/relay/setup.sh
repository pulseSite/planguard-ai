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
if [ ! -f /etc/planguard-relay.env ]; then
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
Description=PlanGuard relay daily run
[Timer]
OnCalendar=*-*-* 06:40:00 Asia/Jerusalem
Persistent=true
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now planguard-relay.timer >/dev/null
echo "== Checking that the committees service answers from this server =="
sudo -u planguard node /opt/planguard-relay/complot-relay.mjs --check || true
echo
echo "== Last step: copy this value into Railway as the variable RELAY_TOKEN =="
grep RELAY_TOKEN /etc/planguard-relay.env | cut -d= -f2
echo "(Do not send it in chat.) Daily run: 06:40 Israel time. Manual run: systemctl start planguard-relay; logs: journalctl -u planguard-relay"

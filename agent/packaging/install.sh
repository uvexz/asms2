#!/usr/bin/env bash
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Please run as root: sudo ./install.sh" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ ! -f "$SCRIPT_DIR/asms2-vps-agent" ]; then
  echo "asms2-vps-agent binary not found next to install.sh" >&2
  exit 1
fi

if ! command -v systemctl >/dev/null 2>&1; then
  echo "systemd (systemctl) is required" >&2
  exit 1
fi

if ! id asms2-vps >/dev/null 2>&1; then
  useradd --system --home-dir /var/lib/asms2-vps --shell /usr/sbin/nologin asms2-vps 2>/dev/null \
    || useradd -r -d /var/lib/asms2-vps -s /sbin/nologin asms2-vps
fi

install -d -m 0755 /opt/asms2-vps /etc/asms2-vps
install -d -m 0700 -o asms2-vps -g asms2-vps /var/lib/asms2-vps
install -m 0755 "$SCRIPT_DIR/asms2-vps-agent" /opt/asms2-vps/asms2-vps-agent

if [ ! -f /etc/asms2-vps/config.json ]; then
  install -m 0640 -o root -g asms2-vps "$SCRIPT_DIR/config.example.json" /etc/asms2-vps/config.json
else
  # 配置文件可存放静态密钥字段（apiToken/webhookSecret），收紧为 root 可写、服务组只读，其他用户不可读
  chown root:asms2-vps /etc/asms2-vps/config.json 2>/dev/null || true
  chmod 0640 /etc/asms2-vps/config.json
fi

CREATED_ENV=0
if [ ! -f /etc/asms2-vps/env ]; then
  GENERATED_TOKEN="$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  umask 077
  cat > /etc/asms2-vps/env <<EOF
ASMS_VPS_API_TOKEN=${GENERATED_TOKEN}
# ASMS_VPS_TLS_CERT=/var/lib/asms2-vps/tls/fullchain.pem
# ASMS_VPS_TLS_KEY=/var/lib/asms2-vps/tls/privkey.pem
EOF
  chmod 0600 /etc/asms2-vps/env
  CREATED_ENV=1
fi

install -m 0644 "$SCRIPT_DIR/asms2-vps-agent.service" /etc/systemd/system/asms2-vps-agent.service
systemctl daemon-reload
systemctl enable asms2-vps-agent >/dev/null 2>&1 || true
systemctl restart asms2-vps-agent

echo ""
echo "asms2-vps-agent installed and started."
echo "  HTTP API (bind): 127.0.0.1:8080 (put Caddy/Nginx HTTPS reverse proxy in front)"
echo "  SMTP listen:     :25"
echo "  Data directory:  /var/lib/asms2-vps"
if [ "$CREATED_ENV" -eq 1 ]; then
  echo ""
  echo "Generated API token (save this into asms2 provider API Key):"
  echo "  ${GENERATED_TOKEN}"
  echo "It is stored in /etc/asms2-vps/env."
else
  echo ""
  echo "Kept existing /etc/asms2-vps/env. Edit it with 'sudoedit /etc/asms2-vps/env' if needed."
fi

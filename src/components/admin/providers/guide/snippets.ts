/**
 * 各语言指南共用的代码 / 命令片段（Shell 与 Caddy 配置本身不需要翻译，
 * 避免三套文案各自维护命令导致漂移；说明文字放在正文里）。
 */

export const VPS_RELEASE_BASE =
  'https://github.com/uvexz/asms2/releases/latest/download'

export function vpsInstallCommand(arch: 'amd64' | 'arm64'): string {
  const pkg = `asms2-vps-agent-linux-${arch}`
  return [
    '(',
    '  set -euo pipefail',
    `  PKG=${pkg}`,
    `  BASE=${VPS_RELEASE_BASE}`,
    '  TMP_DIR="$(mktemp -d)"',
    '  trap "rm -rf $TMP_DIR" EXIT',
    '  cd "$TMP_DIR"',
    '  curl -fsSLO "$BASE/$PKG.tar.gz"',
    '  curl -fsSLO "$BASE/SHA256SUMS"',
    '  grep "  $PKG.tar.gz$" SHA256SUMS | sha256sum -c -',
    '  sudo mkdir -p /opt/asms2-vps',
    '  sudo tar -xzf "$PKG.tar.gz" -C /opt/asms2-vps --strip-components=1',
    '  cd /opt/asms2-vps',
    '  sudo ./install.sh',
    ')',
  ].join('\n')
}

export const VPS_ENV_EXAMPLE = [
  '# Edit with: sudoedit /etc/asms2-vps/env',
  '# After saving changes, run: sudo systemctl restart asms2-vps-agent',
  'ASMS_VPS_API_TOKEN=<paste-64-hex-token>',
  'ASMS_VPS_LISTEN=127.0.0.1:8080',
  'ASMS_VPS_SMTP_LISTEN=:25',
  'ASMS_VPS_DATA_DIR=/var/lib/asms2-vps',
  '# Optional inbound STARTTLS cert (copy to data dir first, see guide):',
  '# ASMS_VPS_TLS_CERT=/var/lib/asms2-vps/tls/fullchain.pem',
  '# ASMS_VPS_TLS_KEY=/var/lib/asms2-vps/tls/privkey.pem',
].join('\n')

export function caddySnippet(apiBaseUrl: string): string {
  let host = 'mail-api.example.com'
  try {
    host = new URL(apiBaseUrl).hostname || host
  } catch {
    // 使用默认示例主机名
  }
  return [`${host} {`, '    reverse_proxy 127.0.0.1:8080', '}'].join('\n')
}

export const VPS_NGINX_SNIPPET = [
  'server {',
  '    listen 443 ssl http2;',
  '    server_name mail-api.example.com;',
  '',
  '    ssl_certificate     /path/to/fullchain.pem;',
  '    ssl_certificate_key /path/to/privkey.pem;',
  '',
  '    # Go Agent accepts up to 40MB on POST /v1/send; Nginx default 1m causes 413',
  '    client_max_body_size 45m;',
  '',
  '    location / {',
  '        proxy_pass http://127.0.0.1:8080;',
  '        proxy_set_header Host $host;',
  '        proxy_set_header X-Real-IP $remote_addr;',
  '        proxy_set_header X-Forwarded-Proto $scheme;',
  '    }',
  '}',
].join('\n')

export const VPS_TLS_COPY_COMMANDS = [
  'sudo install -d -m 0755 -o asms2-vps -g asms2-vps /var/lib/asms2-vps/tls',
  'sudo cp /etc/letsencrypt/live/mail.example.com/fullchain.pem /var/lib/asms2-vps/tls/fullchain.pem',
  'sudo cp /etc/letsencrypt/live/mail.example.com/privkey.pem /var/lib/asms2-vps/tls/privkey.pem',
  'sudo chown asms2-vps:asms2-vps /var/lib/asms2-vps/tls/*.pem',
  'sudo chmod 0600 /var/lib/asms2-vps/tls/*.pem',
  'sudo systemctl restart asms2-vps-agent',
].join('\n')

export function vpsOpsCommands(): string {
  return [
    '# Service status & live logs',
    'sudo systemctl status asms2-vps-agent',
    'sudo journalctl -u asms2-vps-agent -f',
    '',
    '# Local health check (no auth needed)',
    'curl -s http://127.0.0.1:8080/healthz',
    '',
    '# Queue backlog, dead letters & last errors (replace <token>)',
    'curl -s -H "Authorization: Bearer <token>" \\',
    '  {apiBaseUrl}/v1/status',
    '',
    '# Replay dead-letter webhooks after fixing root cause (e.g. re-synced secret)',
    'curl -s -X POST -H "Authorization: Bearer <token>" \\',
    '  {apiBaseUrl}/v1/webhooks/replay-dead',
  ].join('\n')
}

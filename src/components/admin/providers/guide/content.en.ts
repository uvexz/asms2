import type { ProviderGuideMap } from './types'
import {
  VPS_ENV_EXAMPLE,
  VPS_NGINX_SNIPPET,
  VPS_TLS_COPY_COMMANDS,
  caddySnippet,
  vpsInstallCommand,
  vpsOpsCommands,
} from './snippets'

export const enGuides: ProviderGuideMap = {
  vps: {
    kind: 'vps',
    title: 'Self-hosted VPS (Go Agent) Setup Guide',
    summary:
      'Run the Go mail gateway (built from agent/) on your own VPS: asms2 submits outbound mail over an HTTPS management API, and external inbound mail arrives on the VPS over SMTP on port 25 and is POSTed back to asms2 with Standard Webhooks signatures. Ideal if you want zero per-message fees and full control over your MX and sending reputation.',
    capabilities: ['Sending', 'Receiving', 'Domain API', 'Automatic DNS verification', 'Requires HTTPS reverse proxy'],
    sections: [
      {
        id: 'architecture-keys',
        title: 'First: architecture and the three different credentials',
        blocks: [
          {
            type: 'p',
            text: 'Traffic flows in two opposite directions. The most common mistake is mixing up the provider **API Key** with the **Webhook signing secret** — they are two different keys:',
          },
          {
            type: 'table',
            headers: ['Credential', 'Direction & purpose', 'Where to enter it'],
            rows: [
              [
                'Agent API Token (`ASMS_VPS_API_TOKEN`)',
                'asms2 → VPS: Bearer token for HTTP management APIs (send mail, domains, status)',
                'The **API Key** field in the provider form. Must match `ASMS_VPS_API_TOKEN` in `/etc/asms2-vps/env` on the VPS.',
              ],
              [
                'Webhook signing secret (random, ≥8 chars)',
                'VPS → asms2: HMAC signature headers (`webhook-id` / `webhook-timestamp` / `webhook-signature`) on callbacks',
                'Generated when creating/selecting an endpoint in **Deploy & Sync**. **Pushed automatically over HTTPS from the server** when you click Sync — never typed manually into a VPS file.',
              ],
              [
                'Mail hostname (`publicHostname`)',
                'Outbound `EHLO` name, target of inbound MX records, TLS certificate CN and reverse DNS (PTR) target',
                'The `publicHostname` input in **Deploy & Sync**, e.g. `mail.example.com`.',
              ],
            ],
          },
          {
            type: 'list',
            items: [
              'Main app → Go: `apiBaseUrl` must be a publicly reachable **HTTPS** URL (HTTPS is enforced in production). Requests carry `Authorization: Bearer <API Key>` and 3xx redirects are rejected.',
              'Go → main app: posts to `{origin}/api/webhooks/vps/<endpointId>` with `version: 1` and type `inbound` (base64 raw MIME) or `status` (`sent` / `delivered` / `bounced` / `failed`).',
              'Inbound bodies are delivered **once inside the webhook payload** — Go has no fetch-by-id endpoint. Raw messages are persisted in the on-disk spool and retried automatically.',
            ],
          },
        ],
      },
      {
        id: 'prerequisites',
        title: 'Prerequisites: VPS, ports, DNS and reverse DNS (do this first)',
        blocks: [
          {
            type: 'list',
            items: [
              '**OS**: Linux (`amd64` or `arm64`) with `systemd`, `root`/`sudo`, plus `curl` and `sha256sum` for verifying the release tarball.',
              '**IP & domain**: pick a domain or dedicated subdomain that is not competing with an existing corporate mailbox MX. Also create a subdomain for the Agent API (e.g. `mail-api.example.com`) pointing to the VPS IP.',
              '**PTR (rDNS)**: in your VPS/hosting provider console, set the PTR record of the server IP to `publicHostname` (e.g. `mail.example.com`) matching its A/AAAA record. Without matching PTR, major receivers (Gmail, Outlook) frequently reject or spam-folder your mail.',
              '**Clock sync**: enable NTP on the VPS. Webhook timestamp tolerance is ±300 seconds; clock drift beyond 5 minutes causes 401 responses and queue retries.',
              '**Site HTTPS**: the Site URL under Site Settings (or `BETTER_AUTH_URL`) must use `https://` unless loopback, otherwise **Sync config to VPS** is refused.',
            ],
          },
          {
            type: 'callout',
            tone: 'warning',
            text: '**Port 25 is the #1 blocker**: ① Open **inbound TCP 25** in your cloud security group / firewall to receive mail. ② Many clouds (AWS, GCP, Azure, Alibaba Cloud, Tencent Cloud, etc.) block **outbound TCP 25** by default — you must request unblocking via a support ticket or mail will be received but never sent (outbound jobs stay queued and retrying).',
          },
        ],
      },
      {
        id: 'install',
        title: 'Step 1: Install the Go Agent on your VPS',
        blocks: [
          {
            type: 'p',
            text: 'The commands below download the GitHub Release tarball, verify its SHA256 checksum, and run the bundled `install.sh` (choose amd64 for typical x86_64 servers, arm64 for ARM servers such as Oracle ARM):',
          },
          {
            type: 'code',
            label: 'linux/amd64 (most x86 servers)',
            code: vpsInstallCommand('amd64'),
          },
          {
            type: 'code',
            label: 'linux/arm64 (ARM64 servers)',
            code: vpsInstallCommand('arm64'),
          },
          {
            type: 'p',
            text: 'What `install.sh` does automatically:',
          },
          {
            type: 'list',
            items: [
              'Creates the unprivileged system user `asms2-vps` and data directory `/var/lib/asms2-vps` (DKIM private keys & queues, mode `0700`).',
              'Writes `/etc/asms2-vps/config.json` (`0640 root:asms2-vps`) and `/etc/asms2-vps/env` (`0600`). **First install generates a 64-char hex `ASMS_VPS_API_TOKEN` and prints it once**, while also saving it to `env`. Re-running `install.sh` never overwrites an existing token.',
              'Installs and starts `asms2-vps-agent.service`: HTTP API on `127.0.0.1:8080`, SMTP on `:25` (via `CAP_NET_BIND_SERVICE`), with systemd hardening (`ProtectSystem=strict`, `NoNewPrivileges`, etc.).',
            ],
          },
          {
            type: 'code',
            label: 'Show the generated API Token (paste into provider API Key)',
            code: 'sudo grep ASMS_VPS_API_TOKEN /etc/asms2-vps/env',
          },
        ],
      },
      {
        id: 'env-proxy',
        title: 'Step 2: Environment variables, HTTPS reverse proxy and TLS',
        blocks: [
          {
            type: 'p',
            text: 'The management API binds plain HTTP on `127.0.0.1:8080` only — expose it publicly via Caddy or Nginx over HTTPS. Edit `/etc/asms2-vps/env` as needed:',
          },
          {
            type: 'code',
            label: '/etc/asms2-vps/env example',
            code: VPS_ENV_EXAMPLE,
          },
          {
            type: 'table',
            headers: ['Variable', 'Default', 'Notes'],
            rows: [
              ['`ASMS_VPS_API_TOKEN`', 'Required', 'HTTP API Bearer token (min 8 chars, ≥24 recommended). Cannot be changed via API. Repeated auth failures are rate-limited per source IP (20/min → HTTP 429).'],
              ['`ASMS_VPS_LISTEN`', '`127.0.0.1:8080`', 'Management API bind address. Keep on loopback behind an HTTPS reverse proxy.'],
              ['`ASMS_VPS_SMTP_LISTEN`', '`:25`', 'Inbound SMTP listener.'],
              ['`ASMS_VPS_DATA_DIR`', '`/var/lib/asms2-vps`', 'Persistent state directory (DKIM keys, queues, pushed config).'],
              ['`ASMS_VPS_TLS_CERT` / `ASMS_VPS_TLS_KEY`', 'Empty', 'Optional PEM cert/key for inbound SMTP `STARTTLS` (changing paths requires a restart).'],
              ['`ASMS_VPS_WEBHOOK_MAX_BYTES`', '`10737418240` (10 GiB)', 'Active webhook spool disk budget. When exceeded, inbound `DATA` answers `451` backpressure to protect your disk.'],
              ['`ASMS_VPS_SMTP_MAX_CONNS` / `_PER_IP`', '`512` / `32`', 'Inbound SMTP concurrency caps (global / per IP); excess connections get `421` and are closed.'],
              ['`ASMS_VPS_OUTBOUND_DISABLE_STARTTLS`', 'Empty (false)', 'Set `true` to disable opportunistic outbound STARTTLS (emergency troubleshooting only).'],
            ],
          },
          {
            type: 'code',
            label: 'Option A: Caddy reverse proxy (automatic HTTPS certificates, recommended)',
            code: caddySnippet('{apiBaseUrl}'),
          },
          {
            type: 'code',
            label: 'Option B: Nginx reverse proxy (set client_max_body_size explicitly)',
            code: VPS_NGINX_SNIPPET,
          },
          {
            type: 'callout',
            tone: 'warning',
            text: '**Inbound STARTTLS certificate permissions trap**: the service runs as `asms2-vps` (non-root) and **cannot read** root-only private keys under `/etc/letsencrypt/live/`. Copy certs to `/var/lib/asms2-vps/tls/` with ownership `asms2-vps` and mode `0600` (commands below), point `env` paths there and restart once. In an ACME renew deploy hook, repeat the copy and click **Sync config to VPS** once — renewed files at the same paths are hot-reloaded atomically without a restart. Omitting inbound certs does not affect outbound STARTTLS.',
          },
          {
            type: 'code',
            label: 'Copy certificates into the data directory',
            code: VPS_TLS_COPY_COMMANDS,
          },
        ],
      },
      {
        id: 'panel',
        title: 'Step 3: Fill the provider form in asms2 and sync',
        blocks: [
          {
            type: 'steps',
            items: [
              {
                title: 'Fill Add Provider',
                text: 'Type: `VPS 自建（Go Agent）`. **API Base URL**: public HTTPS URL of your reverse proxy (e.g. `{apiBaseUrl}`, no sub-path). **API Key**: value of `ASMS_VPS_API_TOKEN` from `/etc/asms2-vps/env`. Saving automatically opens **Deploy & Sync**.',
              },
              {
                title: 'Prepare the webhook endpoint',
                text: 'In **Deploy & Sync**, create an endpoint if none exists (name + signing secret, click Regenerate for a random one). Secret must be at least 8 characters.',
              },
              {
                title: 'Set publicHostname and click Sync',
                text: 'Enter the FQDN whose A record and PTR you configured (e.g. `{publicHostname}`) as the VPS mail hostname, then click **Sync config to VPS**.',
              },
              {
                title: 'Check the synced result',
                text: 'After a successful sync, the modal shows the exact webhook URL pushed by the server (`https://<site-domain>/api/webhooks/vps/<endpointId>`). Before sync, the displayed URL is a preview built from your browser origin — if you access the admin panel via LAN IP, rely on the post-sync URL and Site Settings URL.',
              },
            ],
          },
          {
            type: 'p',
            text: 'Syncing calls `PUT /v1/config` on the Agent over HTTPS and pushes `webhookUrl`, `webhookSecret`, `publicHostname` and the allowlist of all non-`disabled` domains bound to this provider, and saves `publicHostname` into the provider `externalAccountId`.',
          },
          {
            type: 'callout',
            tone: 'info',
            text: 'Re-run **Sync config to VPS** any time you rotate an endpoint secret or change domain bindings. The `webhookSecret` never appears in the browser — the server decrypts it and pushes it straight to the Agent over HTTPS.',
          },
        ],
      },
      {
        id: 'domains',
        title: 'Step 4: Add domains, publish DNS and enable mail flow',
        blocks: [
          {
            type: 'steps',
            items: [
              {
                title: 'Add a domain in Domain Management bound to this VPS provider',
                text: 'asms2 calls Go `POST /v1/domains`. Go generates an RSA-2048 DKIM keypair and returns 4 record types (table below). **You must have synced `publicHostname` first**, or adding a domain fails with publicHostname not configured.',
              },
              {
                title: 'Publish DNS records',
                text: 'Prefer a subdomain (e.g. `inbox.example.com`) so you do not hijack root-domain corporate MX.',
              },
              {
                title: 'Click Verify',
                text: 'asms2 calls `POST /v1/domains/{domain}/verify` and refreshes details. Go checks MX, SPF, DKIM and DMARC in parallel (shared 12s timeout). MX containing `publicHostname`, SPF starting with `v=spf1`, and matching DKIM `p=` mark the domain `verified` (DMARC is informational).',
              },
              {
                title: 'Enable Receiving / Sending',
                text: 'Turn on receiving and sending on the domain and run an external send + reply test.',
              },
            ],
          },
          {
            type: 'table',
            headers: ['Type', 'Name', 'Value (example)', 'Purpose'],
            rows: [
              ['MX', '`your-domain` (e.g. `inbox.example.com`)', '`{publicHostname}` (priority 10)', 'Routes external mail for the domain to your VPS'],
              ['TXT (SPF)', '`your-domain`', '`v=spf1 mx ~all`', 'Authorizes your MX host to send for the domain'],
              ['TXT (DKIM)', '`asms._domainkey.your-domain`', 'Exact long key string returned by the API (`p=...`)', 'Verifies outbound DKIM signatures'],
              ['TXT (DMARC)', '`_dmarc.your-domain`', '`v=DMARC1; p=none` (tighten later)', 'Declares DMARC policy'],
            ],
          },
          {
            type: 'list',
            items: [
              '**Anti-open-relay allowlist**: public port 25 accepts `RCPT` only for domains in `dyn.Domains` (`554 Relay access denied` otherwise). Creating a domain in asms2 adds it automatically; setting it `disabled` calls `PATCH` to remove it; deleting a domain calls `DELETE` to remove domain files and its DKIM key. **Sync config to VPS** replaces the allowlist with all non-disabled bound domains.',
              '**Catch-all & routing**: allowlisted domains receive catch-all mail; asms2 routes by `to`. Unknown addresses or expired aliases are stored under Unrouted Messages (`unrouted_message`) while SMTP still replies 250.',
              '**DKIM regeneration warning**: selector is fixed to `asms`. Deleting a domain deletes its DKIM private key on the Agent; re-adding the same domain generates a **brand new keypair**, so you must update the DKIM TXT in DNS and verify again.',
            ],
          },
        ],
      },
      {
        id: 'ops',
        title: 'Operations commands, webhook retries and dead letters',
        blocks: [
          {
            type: 'code',
            label: 'Useful commands (replace <token> with ASMS_VPS_API_TOKEN)',
            code: vpsOpsCommands(),
          },
          {
            type: 'p',
            text: 'Key `/v1/status` fields: `publicHostname`, `webhookConfigured`, `domainCount`, `outboundQueued`, `webhookPending`, `webhookDead`, `webhookOldestPendingSeconds`, `lastWebhookError`, `lastOutboundError`. Once the queue drains, `lastWebhookError` clears automatically.',
          },
          {
            type: 'table',
            headers: ['Callback HTTP response', 'Agent behavior'],
            rows: [
              ['`2xx`', 'Delivered — delete spool job.'],
              ['`400` / `413` / `422`', 'Non-recoverable — move to `webhooks-dead/` immediately.'],
              ['`401` / `403` / `404` / `408` / `425` / `429` / `5xx` / network errors', 'Backoff retries (`15s → 30s → 1m → 3m → 10m` cap, honoring `Retry-After` up to 1h) for up to **72 hours**, then move to dead letters.'],
            ],
          },
          {
            type: 'p',
            text: 'After fixing secrets/endpoints and re-syncing, jobs still inside the 72h window in the active queue retry automatically. For dead letters, call `POST /v1/webhooks/replay-dead` above to move them back (original `webhook-id` kept; asms2 deduplicates on `(endpointId, webhook-id)`).',
          },
        ],
      },
      {
        id: 'troubleshooting',
        title: 'Troubleshooting matrix and known limits',
        blocks: [
          {
            type: 'table',
            headers: ['Symptom', 'Cause & fix'],
            rows: [
              ['"API Base URL must use https"', 'HTTPS is required in production. Set up Caddy/Nginx TLS reverse proxying to `127.0.0.1:8080` first.'],
              ['Sync fails: site URL is not https', 'Site Settings URL or `BETTER_AUTH_URL` must use `https://` for non-loopback hosts.'],
              ['Sync returns 400 / 429', 'For 400 inspect `error.message` (domain format, `version`, webhook URL policy). For 429, >20 auth failures per minute from this IP — wait `Retry-After` and verify the API Token.'],
              ['Sync 502 or connection timeout', 'Test `curl -H "Authorization: Bearer <token>" {apiBaseUrl}/v1/status`; confirm proxy targets `127.0.0.1:8080`, port 443 is open, and check `journalctl` logs.'],
              ['Add domain: `publicHostname` missing', 'Enter `publicHostname` and click Sync in **Deploy & Sync** before adding domains.'],
              ['Domain verification stuck at `pending`', 'Expand DNS records to see per-record `status`: MX pointing to `publicHostname`, complete DKIM TXT (automatic string splitting in DNS panels is normal), SPF starting with `v=spf1`; wait for TTL after recent changes.'],
              ['External inbound not arriving', 'Run `dig MX your-domain`; open **inbound 25** in cloud security group; check `journalctl` for `RCPT 554` (domain not allowlisted/disabled); check Unrouted Messages (`unrouted_message`) for unknown/expired alias or `receivingEnabled=false`.'],
              ['Outbound stuck queued (`outboundQueued`) or turns `failed`', 'Check **outbound TCP 25** unblock with cloud provider, `lastOutboundError` in `/v1/status`, target MX and Null MX (`.` bounces immediately), PTR and SPF/DKIM. Retry backoff: `1m, 5m, 15m, 30m, 1h`, max 24 attempts or 24h.'],
              ['Status `failed` instead of `bounced`', 'Intentional semantics: RCPT 5xx (bad recipient) = `bounced`; `MAIL FROM` domain rejection or `DATA` content/policy 5xx = `failed`.'],
              ['Delivered message later shows `bounced`', 'Only genuine DSN bounces (RFC 3464 `Action: failed` or 5.x status) mark `bounced`. Vacation auto-replies (OOO) and human replies to Return-Path never trigger fake bounces.'],
              ['`webhookDead > 0`', 'Check `lastWebhookError` and logs. 401 usually means endpoint secret changed without re-syncing → click Sync. Dead-lettered jobs → run `replay-dead`.'],
              ['Sender gets 552 for large attachments', 'Raw MIME > **3.5 MB** or overlong lines get a permanent `552` at `DATA` (keeps base64 JSON under main app\'s 5,000,000-char webhook cap) — not retried.'],
            ],
          },
          {
            type: 'list',
            items: [
              '**Multi-envelope recipient limit**: when external SMTP delivers multiple `RCPT TO`s in one transaction, only the first routable local mailbox gets a message record (other addresses stay in its `to`). For mailing lists, prefer an API provider that fans out per recipient.',
              '**No client SMTP AUTH**: port 25 only accepts MTA deliveries; it does not accept username/password logins. Main app sends via HTTPS API.',
              '**Backups**: `/var/lib/asms2-vps` holds DKIM private keys, synced config and pending queues. Deleted spool files cannot be refetched — back up this directory regularly.',
            ],
          },
        ],
      },
    ],
  },

  resend: {
    kind: 'resend',
    title: 'Resend Setup Guide',
    summary:
      'Full support for sending, receiving, Domain API and Webhooks. Inbound webhooks carry metadata only; asms2 automatically fetches the body via the Resend Receiving API.',
    capabilities: ['Sending', 'Receiving', 'Domain API'],
    sections: [
      {
        id: 'fields',
        title: 'Fields & API Key permissions',
        blocks: [
          {
            type: 'table',
            headers: ['Field', 'What to enter'],
            rows: [
              ['Type / Name', 'Type `Resend`, custom label as you like (useful with multiple accounts).'],
              ['API Key', 'Resend Dashboard → API Keys → Create API Key (`re_...`). Needs sending (`emails.send`), receiving read and domain management permissions for auto domain creation/verification.'],
              ['API Base URL', 'Usually **leave blank** for the official API. Only fill for a custom proxy.'],
              ['Default for sending', 'Turn on to prefer this provider for outbound mail (turns off the previous default).'],
            ],
          },
          { type: 'p', text: 'Keys are stored encrypted with AES-256-GCM; only the last 4 characters are ever displayed.' },
        ],
      },
      {
        id: 'domain',
        title: 'Domains and DNS',
        blocks: [
          {
            type: 'steps',
            items: [
              { title: 'Add domain', text: 'In Domain Management → Add Domain, pick this Resend provider. asms2 creates the domain via Resend API and returns DNS records.' },
              { title: 'Publish DNS', text: 'Add the SPF TXT, DKIM CNAME (`resend._domainkey.…`) and inbound MX. Prefer a dedicated subdomain (e.g. `mail.example.com`) so root-domain corporate MX is untouched.' },
              { title: 'Verify & enable', text: 'Click Verify on the domain card; once `verified`, enable Sending / Receiving.' },
            ],
          },
          {
            type: 'callout',
            tone: 'warning',
            text: 'If the domain already has Google Workspace / Microsoft 365 MX records, **use a subdomain** — changing root MX redirects all incoming mail to Resend.',
          },
        ],
      },
      {
        id: 'webhook',
        title: 'Webhook setup and end-to-end test',
        blocks: [
          {
            type: 'steps',
            items: [
              { title: 'Create endpoint in asms2', text: 'In Webhooks → New Endpoint choose Resend and copy the reserved URL `{origin}/api/webhooks/resend/<endpointId>` (unsaved URLs are discarded when closed).' },
              { title: 'Add Webhook in Resend', text: 'Resend Dashboard → Webhooks → Add Webhook, paste the URL. Required: `email.received`. Recommended: `email.sent`, `email.delivered`, `email.bounced`, `email.complained`, `email.failed`, `email.delivery_delayed`.' },
              { title: 'Paste signing secret', text: 'Paste Resend\'s Signing Secret (`whsec_...`) back into the asms2 endpoint. Verified with Svix headers (`svix-id`, `svix-timestamp`, `svix-signature`).' },
            ],
          },
          { type: 'p', text: 'Send a test message from an external mailbox; it should appear in the inbox within ~20 seconds (list polling interval). Reply to verify outbound status updates.' },
        ],
      },
      {
        id: 'troubleshooting',
        title: 'Common issues',
        blocks: [
          {
            type: 'list',
            items: [
              'Not receiving: check `dig MX your-domain`, Resend domain verification status, and that the asms2 endpoint is enabled with the right `whsec_` secret (401 otherwise).',
              'Event received but body fetch fails: your API Key lacks Receiving read permission.',
            ],
          },
        ],
      },
    ],
  },

  unitpost: {
    kind: 'unitpost',
    title: 'UnitPost Setup Guide',
    summary:
      'Supports sending, receiving and Domain API. Receiving is OFF by default — you must enable Receiving in UnitPost and publish its MX record separately.',
    capabilities: ['Sending', 'Receiving', 'Domain API'],
    sections: [
      {
        id: 'fields',
        title: 'Fields',
        blocks: [
          {
            type: 'table',
            headers: ['Field', 'What to enter'],
            rows: [
              ['API Key', 'UnitPost Console → API Keys. Least-privilege scopes: `emails:send`, `emails:read` (needed to fetch inbound bodies), `domains:write`.'],
              ['API Base URL', 'Optional, defaults to `https://www.unitpost.com`.'],
            ],
          },
        ],
      },
      {
        id: 'domain',
        title: 'Domain, sending verification and Receiving',
        blocks: [
          {
            type: 'steps',
            items: [
              { title: 'Add domain in asms2', text: 'Creates the domain via `POST /api/v1/email/domains` and stores SPF / DKIM / MAIL FROM records. Publish them and click Verify. `verified` or `degraded` can send; `failed` cannot.' },
              { title: 'Enable Receiving', text: 'In UnitPost Console → Domains → Receiving, turn it on (or `PATCH /api/v1/email/domains/{id}` with `{"capabilities":{"receiving":"enabled"}}`).' },
              { title: 'Publish inbound MX', text: 'Publish `receiving.record` MX to DNS, then click Verify in asms2 until `receiving.status = verified` (the MX is merged into the domain DNS list).' },
            ],
          },
          {
            type: 'callout',
            tone: 'warning',
            text: 'Use a **dedicated subdomain** (e.g. `inbox.example.com`) for UnitPost receiving so you do not overwrite corporate MX.',
          },
        ],
      },
      {
        id: 'webhook',
        title: 'Webhook setup (Svix)',
        blocks: [
          {
            type: 'steps',
            items: [
              { title: 'Create endpoint in asms2', text: 'Copy `{origin}/api/webhooks/unitpost/<endpointId>` from New Endpoint.' },
              { title: 'Create Webhook in UnitPost', text: 'Subscribe `email.received` plus `email.sent` / `email.delivered` / `email.bounced` / `email.complained` / `email.failed` / `email.suppressed` / `email.delivery_delayed`. Optional `include_text` adds 64KB plain text, but asms2 always fetches full bodies via `GET /email/received/{id}`.' },
              { title: 'Paste signing secret', text: 'Paste the Svix Signing Secret (`whsec_...`) verbatim into the asms2 endpoint.' },
            ],
          },
        ],
      },
      {
        id: 'troubleshooting',
        title: 'Common issues',
        blocks: [
          { type: 'list', items: ['Svix timestamp tolerance is ±5 minutes — keep server clocks synced.', 'Metadata arrives without body: check API Key has `emails:read`.'] },
        ],
      },
    ],
  },

  ahasend: {
    kind: 'ahasend',
    title: 'AhaSend Setup Guide',
    summary:
      'EU-based transactional email. Requires both API Key and Account ID (account UUID). Delivery events use Webhooks; inbound mail uses Routes (`message.routing` events carry body and attachments inline).',
    capabilities: ['Sending', 'Receiving', 'Domain API', 'Requires Account ID'],
    sections: [
      {
        id: 'fields',
        title: 'API Key and Account ID',
        blocks: [
          {
            type: 'table',
            headers: ['Field', 'What to enter'],
            rows: [
              ['API Key', 'AhaSend Console → API Keys → create v2 Key with at least `messages:send:all` (or per-domain `messages:send:{domain}`) plus `domains:read` / `domains:write`.'],
              ['Account ID', '**Required**: account UUID in AhaSend account settings. API paths are `/v2/accounts/{account_id}/...`, so nothing works without it.'],
              ['API Base URL', 'Optional, defaults to `https://api.ahasend.com`.'],
            ],
          },
        ],
      },
      {
        id: 'domain',
        title: 'Domains and inbound Routes',
        blocks: [
          {
            type: 'list',
            items: [
              'Sending domain: created via `POST /domains`. Verify calls `check-dns`. `dns_valid = true` → `verified`; a `paused` domain cannot send.',
              'Inbound MX: point the domain MX to the host given by AhaSend (dedicated subdomain recommended).',
              'Routes: in AhaSend Console → Routes, create a route matching your address pattern (e.g. `*@inbox.example.com`), set the Webhook URL to your asms2 endpoint, and enable **include attachments / headers** so bodies and attachments are included.',
            ],
          },
        ],
      },
      {
        id: 'webhook',
        title: 'Two secret types: Route Secret vs Webhook Secret',
        blocks: [
          {
            type: 'table',
            headers: ['Purpose', 'Source', 'Prefix', 'Events'],
            rows: [
              ['Inbound mail (core)', 'Route secret from Routes', '`aha-rsec-...`', '`message.routing` (includes body & attachments)'],
              ['Delivery status updates', 'Secret from Console Webhooks', '`aha-whsec-...`', '`message.reception` / `message.delivered` / `message.transient_error` / `message.bounced` / `message.failed` / `message.suppressed`'],
            ],
          },
          {
            type: 'p',
            text: 'Callback URL is `{origin}/api/webhooks/ahasend/<endpointId>`. Paste secrets verbatim WITH the `aha-rsec-` or `aha-whsec-` prefix (used raw as HMAC key, no base64 decoding). If routes and webhooks use different secrets, create two asms2 endpoints and point each AhaSend URL to its matching endpoint.',
          },
        ],
      },
      {
        id: 'troubleshooting',
        title: 'Common issues',
        blocks: [
          { type: 'list', items: ['401: usually a Route paired with an `aha-whsec-` secret or stripped prefix.', 'No inbound: check MX, Route enabled status and address pattern, and Route Webhook URL.', '403/404 on send: verify Account ID and API Key scope for that domain.'] },
        ],
      },
    ],
  },

  groundmail: {
    kind: 'groundmail',
    title: 'Groundmail Setup Guide',
    summary:
      'Sending looks like Resend (`gm_...` key), but domain APIs, inbound fetching and Stripe-style signatures are Groundmail-specific. Choose the `Groundmail` type — not Resend-compatible.',
    capabilities: ['Sending', 'Receiving', 'Domain API'],
    sections: [
      {
        id: 'fields',
        title: 'Fields',
        blocks: [
          {
            type: 'table',
            headers: ['Field', 'What to enter'],
            rows: [
              ['API Key', 'Groundmail Console → API Keys (`gm_...`). Needs sending, inbound read (`GET /received-emails`) and domain read/write permissions.'],
              ['API Base URL', 'Optional, defaults to `https://api.groundmail.dev`.'],
            ],
          },
        ],
      },
      {
        id: 'domain',
        title: 'Domain verification and enabling inbound',
        blocks: [
          {
            type: 'steps',
            items: [
              { title: 'Add domain and publish records', text: 'Creates domain via `POST /domains` and returns ownership TXT (`_groundmail.<domain>`), DKIM (`<selector>._domainkey`) and return-path (`send.` subdomain CNAME).' },
              { title: 'Verification rules', text: 'Domain becomes `verified` when DKIM and return-path pass (DMARC is informational). Groundmail may return 400 if its mail servers have not synced DNS yet — retry in a few minutes.' },
              { title: 'Enable Inbound manually (required)', text: 'Enable `inbound` in Groundmail Console → Domain (or `PATCH /domains/{id}` with `{"inbound_enabled": true}`).' },
              { title: 'Publish inbound MX', text: 'Publish `<your-domain> MX 10 mx.groundmail.dev`, then click Verify in asms2 to merge `inbound_records` and confirm `inbound_status = active`.' },
            ],
          },
          { type: 'callout', tone: 'warning', text: 'Always use a dedicated subdomain (e.g. `mail.example.com`) for inbound MX to avoid hijacking corporate mail.' },
        ],
      },
      {
        id: 'webhook',
        title: 'Webhook setup (Stripe-style signature)',
        blocks: [
          {
            type: 'list',
            items: [
              'Endpoint URL: `{origin}/api/webhooks/groundmail/<endpointId>`.',
              'Subscribe `email.received` plus `email.sent` / `email.delivered` / `email.delivery_delayed` / `email.bounced` / `email.complained` / `email.failed` / `email.suppressed`.',
              'The `whsec_...` secret is **shown only once on creation** — paste it verbatim into asms2 immediately.',
              'Signature header `Groundmail-Signature: t=<sec>,v1=<hex>` with HMAC-SHA256 using the raw `whsec_...` string, ±5 min window.',
            ],
          },
        ],
      },
      {
        id: 'troubleshooting',
        title: 'Common issues',
        blocks: [
          { type: 'list', items: ['`email.opened` / `email.clicked` / `mailbox.*` events are recorded as `ignored`.', 'Body fetch failures: check API Key permission for `GET /received-emails`.'] },
        ],
      },
    ],
  },

  mailtrap: {
    kind: 'mailtrap',
    title: 'Mailtrap Setup Guide',
    summary:
      'Sending uses `send.api.mailtrap.io`; domain and inbound management use `mailtrap.io/api`. After DNS passes, domains still undergo a compliance review (`compliant`) — `pending` during that review is normal.',
    capabilities: ['Sending', 'Receiving', 'Domain API', 'Batched webhooks'],
    sections: [
      {
        id: 'fields',
        title: 'API Token',
        blocks: [
          {
            type: 'table',
            headers: ['Field', 'What to enter'],
            rows: [
              ['API Key', 'Mailtrap Console → Settings → API Tokens. Enable Email Sending, Inbound (read), and domain read/write permissions.'],
              ['Account ID', 'Not needed — leave blank.'],
              ['API Base URL', 'Leave blank (defaults to `https://mailtrap.io`). It only affects management APIs; sending always calls `https://send.api.mailtrap.io/api/send`.'],
            ],
          },
        ],
      },
      {
        id: 'domain',
        title: 'Sending domain and Inbound inbox',
        blocks: [
          {
            type: 'steps',
            items: [
              { title: 'Add sending domain', text: '`POST /api/domains` returns SPF TXT, two DKIM CNAMEs and DMARC. `verified` requires both `dns_verified=true` and `compliance_status=compliant`; `non_compliant`/`suspended`/`demo_exhausted` map to `failed`, everything else to `pending`.' },
              { title: 'Compliance review', text: 'Mailtrap has no dedicated verify trigger — the Verify button re-fetches domain details (which triggers a DNS check). Allow a few minutes after DNS passes for compliance review.' },
              { title: 'Create Inbound inbox', text: 'In Mailtrap Console → Inbound, create a folder and an inbox with **custom domain** linked to your sending domain (`*@your-domain` catch-all).' },
              { title: 'Publish inbound MX', text: 'Publish the returned `inbound_mx` MX record (visible in domain DNS list after refresh). Use a subdomain if root MX is taken.' },
            ],
          },
        ],
      },
      {
        id: 'webhook',
        title: 'Webhook setup (batched)',
        blocks: [
          {
            type: 'list',
            items: [
              'Callback URL: `{origin}/api/webhooks/mailtrap/<endpointId>` (inbound and sending webhooks can share one URL).',
              'For inbound choose type **Inbound Inboxes** and select your inbox. For delivery status choose **Email Sending** and subscribe `delivery` / `bounce` / `soft bounce` / `spam` / `suspension` / `reject`.',
              'Secret: the 32-char hex signing secret in the Webhook details — paste **verbatim**, do not base64 decode.',
            ],
          },
          { type: 'p', text: 'Mailtrap batches events into `{ "events": [...] }` roughly every **30 seconds** (up to 500). Partial batch failures return 5xx so Mailtrap retries; processed items are deduplicated. Expect up to ~30s extra delivery latency.' },
        ],
      },
      {
        id: 'troubleshooting',
        title: 'Common issues',
        blocks: [
          { type: 'list', items: ['Signature header `Mailtrap-Signature` verifies the raw request body — proxies that re-serialize JSON cause 401.', 'Stuck `pending`: check `compliance_status` in Mailtrap Console.'] },
        ],
      },
    ],
  },

  plunk: {
    kind: 'plunk',
    title: 'Plunk Setup Guide',
    summary:
      'Uses your Secret Key (`sk_`, not `pk_`). Inbound forwarding is configured via **Workflows** (a Webhook step forwarding `email.received`), not a classic webhook endpoint list.',
    capabilities: ['Sending', 'Receiving', 'Domain API', 'Self-hostable'],
    sections: [
      {
        id: 'fields',
        title: 'Fields',
        blocks: [
          {
            type: 'table',
            headers: ['Field', 'What to enter'],
            rows: [
              ['API Key', 'Plunk Console → Project Settings → API Keys → **Secret Key** (`sk_...`). Public keys (`pk_...`) can only call `/v1/track` and fail on send.'],
              ['API Base URL', 'Leave blank for hosted Plunk (defaults to `https://next-api.useplunk.com`). Old `api.useplunk.com` was retired (410 Gone) — do not use it. Self-hosted: base URL of your instance without `/api`.'],
              ['Account ID', 'Not required.'],
            ],
          },
        ],
      },
      {
        id: 'domain',
        title: 'Domains and inbound MX',
        blocks: [
          {
            type: 'list',
            items: [
              'Adding a domain produces **3 DKIM CNAMEs** (all required for sending) plus MAIL FROM MX/TXT on the `plunk.<domain>` subdomain.',
              '**Inbound MX (optional)**: `MX <your-domain> → inbound-smtp.<SES region>.amazonaws.com` (priority 10). Plunk only processes inbound MX for domains that have **fully verified sending** (`verified`).',
              'Inbound is catch-all. If the same domain is verified in multiple Plunk projects, every project receives a copy — asms2 deduplicates by `messageId`.',
            ],
          },
          { type: 'callout', tone: 'warning', text: 'Use a dedicated subdomain if your root domain already has corporate email MX records.' },
        ],
      },
      {
        id: 'webhook',
        title: 'Configure forwarding via Workflows (key difference)',
        blocks: [
          {
            type: 'steps',
            items: [
              { title: 'Create endpoint in asms2 first', text: 'Choose Plunk. Plunk payloads have no built-in signature header, so the endpoint secret is a **shared secret you invent**. Copy `{origin}/api/webhooks/plunk/<endpointId>`.' },
              { title: 'Create a Workflow in Plunk', text: 'Plunk Console → **Workflows** → New, trigger on `email.received`.' },
              { title: 'Add a Webhook step', text: 'URL: your asms2 endpoint URL. Method: `POST`. Headers: `{"X-Plunk-Secret": "<exact secret entered in asms2>"}`. **Leave Body empty** to use the default payload (body is in `event.body`; Plunk has no fetch-by-id API).' },
              { title: 'Activate the Workflow', text: '**New workflows are INACTIVE by default — enable it!** For delivery status, create separate workflows for `email.sent` / `email.delivery` / `email.bounce` / `email.complaint` pointing to the same URL and header.' },
            ],
          },
        ],
      },
      {
        id: 'troubleshooting',
        title: 'Common issues',
        blocks: [
          { type: 'list', items: ['Inbound visible in Plunk Activity but missing in asms2: Workflow is disabled, wrong trigger, or wrong/missing `X-Plunk-Secret` header.', 'Do not subscribe `email.open` / `email.click` — they are stored as `ignored`.'] },
        ],
      },
    ],
  },

  reloop: {
    kind: 'reloop',
    title: 'Reloop Setup Guide',
    summary:
      'Authenticates with `x-api-key: rl_...` (not Bearer). Supports sending, receiving and Domain API; inbound webhooks carry metadata and asms2 fetches bodies using `email_id`.',
    capabilities: ['Sending', 'Receiving', 'Domain API'],
    sections: [
      {
        id: 'fields',
        title: 'API Key and domain DNS',
        blocks: [
          {
            type: 'list',
            items: [
              'Create an API Key in Reloop Console (`rl_...`, shown once). Account ID is not needed; API Base URL can stay blank (`https://reloop.sh`).',
              'Domain creation enables both `sending_email` and `receiving_email` and stores all returned `dnsRecords[]`.',
              'Domain `status = active` maps to `verified`. Verify calls Reloop verify API, which checks DNS **asynchronously** (returns `verifying`) — click Verify again after ~15 seconds if still `pending`.',
              'Publish the `purpose=receiving` MX record (typically `inbound.reloop.sh`). Use a subdomain if root MX is already in use.',
            ],
          },
        ],
      },
      {
        id: 'webhook',
        title: 'Webhook setup (account-level endpoint)',
        blocks: [
          {
            type: 'steps',
            items: [
              { title: 'Create endpoint in asms2', text: 'Copy `{origin}/api/webhooks/reloop/<endpointId>`.' },
              { title: 'Add Webhook in Reloop', text: 'Reloop Console → Webhooks → New endpoint (no workflow needed), paste the URL. Subscribe at least `email.received`, plus `email.sent` / `email.delivered` / `email.bounced` / `email.failed` / `email.complained` / `email.delivery_delayed` for status updates.' },
              { title: 'Paste secret', text: 'Paste the endpoint signing secret (`whsec_...`) verbatim. Header is `Reloop-Signature: t=<sec>,v1=<hex>`; key is used raw (no base64 decoding).' },
            ],
          },
        ],
      },
      {
        id: 'troubleshooting',
        title: 'Common issues',
        blocks: [
          { type: 'list', items: ['Present in Reloop Inbox but missing in asms2: verify `email.received` is subscribed and that Reloop auto-creates an Inbox for arbitrary recipients under your account config.', 'Timestamp window ±5 minutes; deduplicates on `Reloop-Id` (`whev_...`).'] },
        ],
      },
    ],
  },

  cloudflare: {
    kind: 'cloudflare',
    title: 'Cloudflare Email Routing Setup Guide',
    summary:
      '**Receive-only** (no sending, no API Key, no Domain API). A Cloudflare Worker generated by asms2 receives mail from Email Routing, signs it and POSTs the raw MIME back to asms2.',
    capabilities: ['Receive only', 'No API Key', 'Deploys a Cloudflare Worker'],
    sections: [
      {
        id: 'overview',
        title: 'Create the provider (no secret required)',
        blocks: [
          {
            type: 'steps',
            items: [
              { title: 'Add Cloudflare Email Routing', text: 'Pick type `Cloudflare Email Routing`, give it a label and save. There is no API Key / Account ID / API Base URL.' },
              { title: 'Open Worker code modal', text: 'It opens automatically after saving (or click Generate Worker Code on the card). Select or create a receiving Webhook endpoint in the modal.' },
            ],
          },
          { type: 'callout', tone: 'info', text: 'Before generating code, configure **Site URL** in Site Settings (or `BETTER_AUTH_URL`). Domain DNS must be hosted on Cloudflare nameservers so Email Routing onboarding works.' },
        ],
      },
      {
        id: 'worker',
        title: 'Deploy the Cloudflare Worker and its secret',
        blocks: [
          {
            type: 'steps',
            items: [
              { title: 'Save the endpoint secret', text: 'A newly generated secret is shown only once in this modal session — **copy it now**. If you lost an existing secret, reset it via Edit on the Webhook endpoint.' },
              { title: 'Deploy Worker code', text: 'Cloudflare Dashboard → Workers & Pages → Create Worker, replace the editor content with the generated code and click Deploy.' },
              { title: 'Add Worker Secret', text: 'Worker → Settings → Variables and Secrets → Add Secret: name `ASMS_WEBHOOK_SECRET` (exact), value = your endpoint signing secret (min 8 chars). Or run `wrangler secret put ASMS_WEBHOOK_SECRET`.' },
              { title: 'Route Email Routing to Worker', text: 'In Cloudflare Dashboard → your domain → Email Routing, set Catch-all (or address rules) action to **Send to a Worker** and pick the Worker you just deployed.' },
            ],
          },
        ],
      },
      {
        id: 'domain',
        title: 'Add domain in asms2 and mark verified manually',
        blocks: [
          {
            type: 'list',
            items: [
              'There is no Domain API — add the domain manually under Domain Management bound to this Cloudflare provider.',
              'Confirm Email Routing is enabled and its MX records are live in Cloudflare, then click Mark Verified on the domain card and enable Receiving.',
              'Sending is disabled for Cloudflare domains (Send toggle is hidden). Configure a separate sending provider and set it as default for outbound mail.',
            ],
          },
        ],
      },
      {
        id: 'troubleshooting',
        title: 'Common issues',
        blocks: [
          { type: 'list', items: ['401 from webhook: `ASMS_WEBHOOK_SECRET` in Cloudflare does not match the asms2 endpoint secret.', 'Mail never reaches Worker: verify Email Routing rules actually use `Send to a Worker` bound to the right Worker.'] },
        ],
      },
    ],
  },

  custom: {
    kind: 'custom',
    title: 'Resend-compatible (Custom Gateway) Setup Guide',
    summary:
      'Reuses the Resend adapter with your custom base URL. Only use this for gateways that genuinely implement the Resend API and Svix webhook protocol.',
    capabilities: ['Sending', 'Receiving', 'Domain API', 'Requires API Base URL'],
    sections: [
      {
        id: 'fields',
        title: 'Fields and compatibility boundary',
        blocks: [
          {
            type: 'table',
            headers: ['Field', 'What to enter'],
            rows: [
              ['API Key', 'Bearer API key issued by your custom gateway.'],
              ['API Base URL', '**Required**: root URL of the Resend-compatible service, e.g. `https://mail.example.com` (no `/emails` suffix — appended automatically).'],
            ],
          },
          {
            type: 'callout',
            tone: 'warning',
            text: 'The gateway must support `POST /emails` for sending, `GET /emails/receiving/{id}` for fetching inbound bodies, Resend domain REST endpoints, and **Svix signature headers** (`svix-id` / `svix-timestamp` / `svix-signature`). Services like Groundmail that only resemble Resend on send must use their own type.',
          },
        ],
      },
      {
        id: 'webhook',
        title: 'Domains and Webhook',
        blocks: [
          {
            type: 'list',
            items: [
              'Domain DNS flow is identical to Resend: create/auto-discover domains and click Verify after publishing records.',
              'Webhook URL: `{origin}/api/webhooks/custom/<endpointId>`. Secret is the gateway\'s `whsec_...` Svix signing secret, pasted verbatim.',
            ],
          },
        ],
      },
    ],
  },
}

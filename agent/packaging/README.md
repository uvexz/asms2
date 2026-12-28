# asms2 VPS Agent

Standalone Go mail agent for asms2 self-hosted VPS provider (`kind = vps`).

## Install

Requires systemd and `root` privileges (or `sudo`). Verify the release checksum before installing:

```bash
PKG=asms2-vps-agent-linux-amd64
BASE=https://github.com/uvexz/asms2/releases/latest/download
curl -fsSLO "$BASE/$PKG.tar.gz"
curl -fsSLO "$BASE/SHA256SUMS"
grep "  $PKG.tar.gz$" SHA256SUMS | sha256sum -c -
sudo mkdir -p /opt/asms2-vps
sudo tar -xzf "$PKG.tar.gz" -C /opt/asms2-vps --strip-components=1
cd /opt/asms2-vps
sudo ./install.sh
```

The script:

- installs `/opt/asms2-vps/asms2-vps-agent` and an `asms2-vps` system user;
- creates `/etc/asms2-vps/config.json` (`0640 root:asms2-vps` — readable by the service group, writable only by root, safe for static keys in JSON) and `/etc/asms2-vps/env` (`0600`, generates a 64-hex API token on first install and prints it once);
- installs and starts `asms2-vps-agent.service` with `CAP_NET_BIND_SERVICE` so the unprivileged user can bind TCP 25, plus systemd sandbox hardening (`ProtectSystem=strict`, `ProtectKernel*`, `RestrictAddressFamilies`, `NoNewPrivileges`, `TimeoutStopSec=60`). Re-running `install.sh` also re-applies `0640 root:asms2-vps` on an existing `config.json`.

If you need arm64 or another architecture, use the matching release tarball (`asms2-vps-agent-linux-amd64.tar.gz` or `asms2-vps-agent-linux-arm64.tar.gz`).

## Environment variables (`/etc/asms2-vps/env`)

| Variable                                               | Default                | Description                                                                                                                                                                                                                                        |
| ------------------------------------------------------ | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ASMS_VPS_API_TOKEN`                                   | (required)             | Bearer token for HTTP API calls from asms2. Minimum 8 chars (tokens shorter than 24 chars trigger a startup warning; use a strong random token). Never changeable via API. Failed auth is rate-limited per source IP (20 failures/min → HTTP 429). |
| `ASMS_VPS_LISTEN`                                      | `127.0.0.1:8080`       | HTTP management API bind address (plain HTTP). Keep on loopback behind an HTTPS reverse proxy; non-loopback bind logs a startup warning.                                                                                                           |
| `ASMS_VPS_SMTP_LISTEN`                                 | `:25`                  | Inbound SMTP listener.                                                                                                                                                                                                                             |
| `ASMS_VPS_DATA_DIR`                                    | `/var/lib/asms2-vps`   | Persistent state directory (DKIM keys, queues, pushed config).                                                                                                                                                                                     |
| `ASMS_VPS_PUBLIC_HOSTNAME`                             | empty                  | Initial `publicHostname` (later replaced by `PUT /v1/config`).                                                                                                                                                                                     |
| `ASMS_VPS_TLS_CERT` / `ASMS_VPS_TLS_KEY`               | empty                  | Optional PEM cert/key paths for inbound SMTP `STARTTLS`. Changing paths requires a process restart; renewing files at the same paths is hot-reloaded atomically on config sync without race.                                                       |
| `ASMS_VPS_WEBHOOK_MAX_BYTES`                           | `10737418240` (10 GiB) | Disk budget for the active webhook spool (`status` jobs get +10% headroom). When exceeded, inbound `DATA` returns `451` backpressure instead of filling the disk.                                                                                  |
| `ASMS_VPS_SMTP_MAX_CONNS` / `ASMS_VPS_SMTP_MAX_PER_IP` | `512` / `32`           | Max concurrent inbound SMTP connections globally / per client IP. Excess connections receive `421 4.3.2` and are closed immediately.                                                                                                               |
| `ASMS_VPS_OUTBOUND_DISABLE_STARTTLS`                   | empty (`false`)        | Set to `true`/`1` to disable opportunistic outbound STARTTLS (not recommended). By default outbound mail negotiates STARTTLS (TLS ≥ 1.2, cert + hostname verified) and falls back to a fresh plaintext connection only if STARTTLS fails.          |

**Inbound STARTTLS cert permissions**: the service runs as `asms2-vps` and cannot read root-only `/etc/letsencrypt/live` private keys. In an ACME deploy hook copy `fullchain.pem` / `privkey.pem` to `/var/lib/asms2-vps/tls/` with `chown asms2-vps:asms2-vps` and mode `0600`, then point `ASMS_VPS_TLS_CERT` / `ASMS_VPS_TLS_KEY` there and restart once. After that, clicking **同步配置到 VPS** reloads renewed cert files without restarting or racing SMTP connections.

## Wiring to asms2

1. In asms2 admin: **发信服务 → 添加服务商 → VPS 自建（Go Agent）**:
   - API Base URL: public HTTPS URL proxied to `127.0.0.1:8080` (e.g. `https://mail-api.example.com`).
   - API Key: value of `ASMS_VPS_API_TOKEN` in `/etc/asms2-vps/env` (keep them identical).
2. Open **部署与同步** on the provider card: create/select a Webhook endpoint, enter `publicHostname` (FQDN with A record + matching PTR), and click **同步配置到 VPS**. This pushes `webhookUrl`, `webhookSecret` and the domain allowlist over HTTPS.
   - The site URL used to build `webhookUrl` must be `https` (unless loopback `http://localhost` / `127.0.0.1` / `::1`). Non-loopback `http://` webhook URLs are rejected by both main app and Agent.
3. Add domains in **域名管理** (bound to this provider). Creating a domain on the Agent automatically adds it to `dyn.Domains` (the authoritative SMTP RCPT allowlist); disabling a domain in main app calls `PATCH /v1/domains/{domain}` to move it out of the allowlist immediately; deleting a domain calls `DELETE /v1/domains/{domain}` to remove domain files + DKIM key + allowlist entry. Re-running **同步配置到 VPS** replaces `dyn.Domains` with all non-disabled bound domains. Click **验证** in DNS after publishing MX/SPF/DKIM records, then enable Receiving / Sending.

## Security, deliverability & limits

- **Anti-open-relay**: public SMTP only accepts `RCPT` for domains in the current `dyn.Domains` allowlist (`554 Relay access denied` otherwise; rejections are logged to journald). Registered domains receive catch-all; whether a mailbox exists/expired is decided by main app `ingestInbound` (`unrouted_message` when unrouted).
- **Inbound size cap**: raw MIME > **3.5 MB** (and lines exceeding protocol line limit) are rejected at `DATA` with **`552`** (permanent), not `451` — sender MTAs bounce instead of retrying for days. Base64 JSON stays under main app's 5,000,000-char webhook cap.
- **Bounce vs OOO/spam**: outbound envelope `MAIL FROM` uses `bounces+<providerMessageId>@<fromDomain>` (VERP). Only messages to `bounces+...` that are verified as genuine bounce reports (RFC 3464 `multipart/report` with `message/delivery-status` `Action: failed` / `Status: 5.x`, `Auto-Submitted: auto-replied` excluded, or conservative null-envelope bounce heuristics) emit `status = bounced` webhooks. Non-DSN mail to `bounces+` (vacation auto-replies, human replies to `Return-Path`, spam) is treated as **ordinary inbound** — it never fabricates `bounced` and its body is not swallowed. `bounces+` local parts must match `vps_` + 24 hex chars.
- **Outbound delivery & status semantics**: `EHLO` uses `publicHostname`. RCPT 5xx marks that recipient `bounced`; `MAIL FROM` / `DATA` stage 5xx (sender domain or content policy rejection) marks remaining recipients `failed` with reason, not `bounced`. Partial success with bounces ends as `bounced` (with a `投递汇总` reason breakdown). A final status is persisted to `outbound/<id>.json` **before** removing `.eml` and enqueuing the status webhook; if status webhook enqueue fails, the background loop retries **webhook notification only** (`statusNotified` flag) — mail is never re-sent. Recipient progress is also persisted after every MX attempt, so restarts/crashes do not re-deliver already-accepted recipients.
- **MX lookup rules**: fallback to domain A/AAAA only happens on NXDOMAIN / confirmed no-MX (`RFC 5321 §5.1`); transient DNS timeouts / SERVFAIL stay queued for retry (never misdeliver to a web server IP). Null MX (`"."`, RFC 7505) bounces immediately. Retry backoff `1m, 5m, 15m, 30m, 1h`, up to 24 attempts or 24 hours.
- **Outbound queue scheduling**: webhook delivery and outbound delivery run in independent worker loops (slow webhook receiver never blocks outbound mail). Per-job overall timeout is 10m, per-MX attempt 3m, dial 20s, command 60s, DATA 120s. Queue state uses in-memory indexes rebuilt on startup (no full-directory JSON unmarshal every 3s); orphan `.tmp-*` files are cleaned at startup and corrupt queue files are isolated as `.corrupt`. MIME/DKIM signing and RSA key generation run outside the global mutex.
- **Webhook retry tiers & DLQ**:
  - `2xx` → delete spool job; `400` / `413` / `422` → move immediately to dead-letter directory `webhooks-dead/` (main app marks these non-recoverable).
  - `401` / `403` / `404` / `408` / `425` / `429` / `5xx` / network errors → backoff retries (`15s → 30s → 1m → 3m → 10m` cap, honoring `Retry-After` up to 1h) for up to **72 hours** (`webhookRetryTTL`), then move to `webhooks-dead/`. This allows fixing a rotated secret + re-sync to recover queued mail within 72h while preventing unbounded disk growth from dead endpoints.
  - Webhook HTTP client follows at most 3 redirects and only to the same host over HTTPS (or loopback HTTP); cross-host redirect targets are rejected and moved to DLQ.
  - **Replay after fixing config**: `curl -X POST -H "Authorization: Bearer <token>" https://<api-host>/v1/webhooks/replay-dead` resets and moves all dead letters back to the active queue (original `webhook-id` kept so main app dedups safely by `(endpointId, webhook-id)`). `/v1/status` exposes `webhookPending`, `webhookDead`, `webhookOldestPendingSeconds`, `lastWebhookError` and `lastOutboundError`.
- **Graceful shutdown**: on SIGTERM the agent first drains HTTP and SMTP ingress concurrently (15s), then gives workers up to 20s to finish in-flight batches before cancelling `workerCtx` (which immediately closes in-flight SMTP sockets via `context.AfterFunc`) and exiting within 5s.

# VPS 自建邮件网关（Go Agent）

## 1. 定位与边界

`vps` 服务商用于接入部署在自有 VPS 上的 Go Agent（源码在仓库 [`agent/`](../../agent/) 目录，主程序适配器在 `src/server/providers/vps.ts`）。能力为 `{ send: true, receive: true, domainApi: true, webhook: true }`。

- **SMTP 只在 VPS 独立进程里**：主程序（asms2）本身依然不监听任何 SMTP/IMAP 端口，也没有 `sendmail` / `net/smtp` 调用。主程序只做两件事：通过 HTTPS 调用 Go 的 API 发件/管域名，以及通过现有 `/api/webhooks/vps/<endpointId>` 接收 Go 的签名 Webhook。
- **发件直连对方 MX 并默认机会型 STARTTLS**：Go 查收件人域名 MX 后直接 SMTP 投递并做 DKIM 签名；对端声明 STARTTLS 时优先建立 TLS 1.2+ 加密会话（校验证书与主机名），仅当对端**不支持** STARTTLS 扩展时才在新连接上回退明文投递（证书或握手失败绝不降级明文）。要求 VPS 有干净的 IP 信誉、正确的 PTR（反向 DNS）以及未被云厂商封锁的出站 TCP 25。
- **收件监听公网 TCP 25**：Go 只放行**当前生效白名单 `dyn.Domains`** 中的域名（不在白名单在 RCPT 阶段回 `554 Relay access denied` 并写 journald 日志，防止开放中继）。白名单内域名按 catch-all 接收，邮箱是否存在、别名是否过期仍由主程序 `ingestInbound` 判定，未知地址照常写 `unrouted_message`，不拒收。
- **退信只认真实 DSN，状态分类区分退信与策略失败**：出站 `MAIL FROM` 使用 `bounces+<providerMessageId>@<fromDomain>`（VERP）。只有发往该地址且确认为真实退信报告的邮件才转成 `status = bounced`；OOO 休假自动回复、人工回复 `Return-Path` 或垃圾邮件不会被误标退信也不会被吞正文（按普通入站处理）。会话内 `RCPT` 5xx 记 `bounced`，`MAIL FROM` / `DATA` 5xx（发件域或内容策略拒绝）记 `failed`。

## 2. 字段映射与密钥边界

全部复用现有三张表字段，**无需新增数据库列或迁移**：

| 主程序字段                            | 用途                                   | 说明                                                                                                                                                                                              |
| ------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `provider_config.api_base_url`        | Go Agent 的 API 基地址                 | 生产环境走 `normalizeApiBaseUrl`：必须公网 `https`、不能是内网字面 IP。适配器 `fetch` 使用 `redirect: 'error'`，拒绝跟随任何 3xx 重定向以防泄露 Bearer Token。例如 `https://mail-api.example.com` |
| `provider_config.api_key_enc`         | 主程序调用 Go HTTP API 的 Bearer Token | 对应 Go 环境变量 `ASMS_VPS_API_TOKEN`（硬下限 8 位；建议 ≥24 位强随机串，Agent 检测到 <24 位会打启动告警）。AES-256-GCM 密文落库，界面只回末四位                                                  |
| `provider_config.external_account_id` | 保存 VPS 邮件主机名 `publicHostname`   | 同步配置时写入，供生成 MX 目标与 Go 出站 `EHLO` / 入站初始 HELO 名称                                                                                                                              |
| `webhook_endpoint.signing_secret_enc` | Go 推送 Webhook 的 HMAC 密钥           | Standard Webhooks 密钥原文。同步时服务端解密后经 HTTPS 推给 Go，页面永不回显                                                                                                                      |

Go 本地持久化（默认 `/var/lib/asms2-vps`，目录权限 `0700`）：

- `config.dynamic.json`（`0600`）：上次推送的 `webhookUrl`、`webhookSecret`、`publicHostname`、权威域名白名单 `domains`、`allowlistInitialized` 迁移标记。解析失败时进程直接报错拒绝启动（不会用空环境变量覆盖丢失回调配置）；队列与配置均以**内存索引**维护，`dyn.Domains` 是 SMTP 收信白名单唯一依据，本地域名文件不再单独放行 RCPT。
- `domains/<domain>.json` / `domains/<domain>.key.pem`：域名状态与 DKIM RSA-2048 私钥（`0600`）。`disabled` 状态由 `dyn.Domains` 实时推导。
- `outbound/<id>.json` + `.eml`：发件队列元数据与已签名 MIME（原子写入）。`job.json` 记录逐收件人 `recipients` 状态、`status`、`completedAt`、`statusNotified`；每次 MX 尝试后落盘进度；终态先写 `status != queued` 再删 `.eml` 再入队状态 Webhook；状态 Webhook 入队失败由后台凭 `statusNotified=false` **只补投 Webhook 不重发邮件**；完成墓碑保留 7 天供幂等命中后清理。损坏 JSON 隔离为 `.corrupt` 并告警，启动清理孤儿 `.tmp-*` 临时文件。
- `webhooks/<eventId>.json`：待推送 Webhook 活动队列。
- `webhooks-dead/<eventId>.json`：死信目录（DLQ）。存放 `400/413/422` 直接归档的任务，以及重试超过 72 小时 TTL 的 401/404/5xx/网络错误任务。死信不自动重试，修复配置后调 `POST /v1/webhooks/replay-dead` 一键重放（保留原 `EventID`，主程序按 `(endpointId, webhook-id)` 去重安全）。

安全边界：

- `PUT /v1/config` **只能**改回调地址、Webhook 密钥、主机名与域名白名单，**改不了** HTTP API Token、监听地址或数据目录——后几项只能改本地配置文件或 `/etc/asms2-vps/env` 并重启。
- 所有 `/v1/*` 接口都要求 `Authorization: Bearer <ASMS_VPS_API_TOKEN>`，常量时间比较；**单 IP 每分钟失败鉴权超过 20 次返回 `429`（带 `Retry-After`）**。
- `PUT /v1/config` 校验 `version`（非 0 必须为 `1`）；`webhookUrl` 非本机回环地址必须 `https`，不能含 userinfo 或 `#fragment`（本机 `127.0.0.1`/`::1`/`localhost` 调试允许 `http`）。Go 的 Webhook `http.Client` 最多跟随 3 次重定向，且只允许**同 host 且非回环 HTTPS（或回环 HTTP）**，跨 host 跳转拒绝并转死信。
- HTTP 服务超时：`ReadHeaderTimeout` 10s、`ReadTimeout` 2m、`WriteTimeout` 60s、`IdleTimeout` 60s、`MaxHeaderBytes` 1MB。监听非回环地址时启动输出告警日志（Agent 自身不终止 TLS，必须放在 HTTPS 反代之后）。
- 运行期**绝不改写** `esmtp.Server` 的 `Domain` / `TLSConfig` 字段：证书通过 `tls.Config.GetCertificate` 从 `atomic.Pointer` 原子读取，`PUT /v1/config` 同步时重新加载同路径证书文件原子替换，消除热更新与 SMTP 握手之间的数据竞争（改 `publicHostname` 后出站 `EHLO` 立即生效；入站 `220` banner 文案中的域名在重启进程后更新，不影响协议正确性）。

## 3. 打包与分发

### 3.1 本地交叉编译

仓库根执行（需要本机装 Go，版本见 `agent/go.mod`）：

```bash
bash scripts/build-vps-agent.sh
```

产物在 `dist/vps-agent/`：

- `asms2-vps-agent-linux-amd64.tar.gz`（约 3.3 MB）
- `asms2-vps-agent-linux-arm64.tar.gz`（约 2.9 MB）
- `SHA256SUMS`

`CGO_ENABLED=0` 纯静态编译。每个压缩包解压后是一个目录，里面有 `asms2-vps-agent` 二进制、`install.sh`、`asms2-vps-agent.service`、`config.example.json` 与 `README.md`。

### 3.2 GitHub Actions Release

`.github/workflows/vps-agent-release.yml`：

- 推送 `vps-agent-v*` 标签（如 `vps-agent-v0.1.0`）自动跑 `go test -race`、交叉编译两个架构并上传 Release 附件（`uvexz/asms2` 仓库下对应 tag 的 Release）。
- 也可以手动触发 `VPS Agent Release`：填 `tag` 时创建/更新该 tag 的 Release；不填则只产出 workflow artifact。
- 主 `.github/workflows/ci.yml` 的 `vps-agent-test` 任务每次 push / PR 跑 `go vet` 与 `go test -race`。

## 4. VPS 部署步骤

### 4.1 安装与启动

以 `linux/amd64` 为例（先校验 SHA256 再执行包内 `install.sh`）：

```bash
( set -euo pipefail
  PKG=asms2-vps-agent-linux-amd64
  BASE=https://github.com/uvexz/asms2/releases/latest/download
  TMP_DIR="$(mktemp -d)"; trap 'rm -rf "$TMP_DIR"' EXIT
  cd "$TMP_DIR"
  curl -fsSLO "$BASE/$PKG.tar.gz"
  curl -fsSLO "$BASE/SHA256SUMS"
  grep "  $PKG.tar.gz$" SHA256SUMS | sha256sum -c -
  sudo mkdir -p /opt/asms2-vps
  sudo tar -xzf "$PKG.tar.gz" -C /opt/asms2-vps --strip-components=1
  cd /opt/asms2-vps
  sudo ./install.sh
)
```

`install.sh` 做的事：

1. 创建系统用户 `asms2-vps` 和数据目录 `/var/lib/asms2-vps`（属主 `asms2-vps`，权限 `0700`）。
2. 安装 `/etc/asms2-vps/config.json` 为 **`0640 root:asms2-vps`**（root 可写、服务组只读、其他用户不可读；已存在的 `config.json` 重新执行安装也会收紧到该权限——避免 JSON 里写静态密钥时全机可读）。首次安装生成 64 位十六进制 `ASMS_VPS_API_TOKEN` 写入 `/etc/asms2-vps/env`（`0600`）并打印一次。重复执行不覆盖已有 token 和 `env`。
3. 安装并启动 systemd 服务：HTTP API 绑 `127.0.0.1:8080`，SMTP 绑 `:25`，非 root 运行 + `CAP_NET_BIND_SERVICE`。systemd 单元额外加固：`ProtectSystem=strict`、`ProtectHome=true`、`PrivateTmp=true`、`NoNewPrivileges=true`、`ProtectKernelTunables=true`、`ProtectKernelModules=true`、`ProtectControlGroups=true`、`LockPersonality=true`、`RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6`、`ReadWritePaths=/var/lib/asms2-vps`、`TimeoutStopSec=60`。

常用运维命令：

```bash
sudo systemctl status asms2-vps-agent
sudo journalctl -u asms2-vps-agent -f
curl -s http://127.0.0.1:8080/healthz
# 带 Token 查队列积压、死信数、最老待推任务年龄与最近推送错误：
curl -s -H "Authorization: Bearer <ASMS_VPS_API_TOKEN>" http://127.0.0.1:8080/v1/status
# 修复密钥/端点配置并重新同步后，把死信队列任务重放回活动队列：
curl -s -X POST -H "Authorization: Bearer <ASMS_VPS_API_TOKEN>" https://mail-api.example.com/v1/webhooks/replay-dead
```

`/v1/status` 返回字段（保留原字段并新增死信与年龄指标）：`ok`、`publicHostname`、`webhookConfigured`、`domainCount`、`outboundQueued`、`webhookPending`、`webhookDead`、`webhookOldestPendingSeconds`、`lastWebhookError`、`lastOutboundError`、`uptimeSeconds`。

**优雅停机**：收到 SIGTERM 后先并发优雅关闭 HTTP 与 SMTP 监听并等在途请求（各 15s 超时，此时 worker 继续收尾），再给 worker 最多 20s 完成当前批次；超时则取消 `workerCtx` 立即断开还在阻塞的 SMTP 连接，最多再等 5s 退出。配合逐 MX 进度落盘，重启不会把已投递成功的收件人再发一遍。

### 4.2 环境变量与配置文件

`/etc/asms2-vps/config.json` 存静态监听与可选限制参数；环境变量优先级高于文件：

| 变量                                                   | 默认                    | 说明                                                                                                                                                 |
| ------------------------------------------------------ | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ASMS_VPS_API_TOKEN`                                   | 必填                    | HTTP 管理 API Bearer Token，至少 8 位（建议 ≥24 位强随机）                                                                                           |
| `ASMS_VPS_LISTEN`                                      | `127.0.0.1:8080`        | HTTP 管理 API 监听地址（非回环会打启动告警，请放在 HTTPS 反代后）                                                                                    |
| `ASMS_VPS_SMTP_LISTEN`                                 | `:25`                   | 入站 SMTP 监听地址                                                                                                                                   |
| `ASMS_VPS_DATA_DIR`                                    | `/var/lib/asms2-vps`    | 数据目录                                                                                                                                             |
| `ASMS_VPS_PUBLIC_HOSTNAME`                             | 空                      | 初始 `publicHostname`（后续以同步推送为准）                                                                                                          |
| `ASMS_VPS_TLS_CERT` / `ASMS_VPS_TLS_KEY`               | 空                      | 入站 `STARTTLS` 证书/私钥路径（JSON 对应 `tlsCertFile`/`tlsKeyFile`）                                                                                |
| `ASMS_VPS_WEBHOOK_MAX_BYTES`                           | `10737418240`（10 GiB） | Webhook 活动队列磁盘预算（JSON `webhookMaxBytes`）；超限入站 `DATA` 回 `451` 让发件方稍后重试，`status` 类小任务有 10% 额外余量                      |
| `ASMS_VPS_SMTP_MAX_CONNS` / `ASMS_VPS_SMTP_MAX_PER_IP` | `512` / `32`            | 入站 SMTP 全局并发连接上限 / 单 IP 并发连接上限（JSON `smtpMaxConnections`/`smtpMaxPerIP`）；超限连接立即回 `421 4.3.2` 关闭，日志每分钟节流打印一次 |
| `ASMS_VPS_OUTBOUND_DISABLE_STARTTLS`                   | 空（关闭）              | 设为 `true`/`1` 可关闭出站机会型 STARTTLS（应急排障用，日常不建议）                                                                                  |

**TLS 证书权限与热加载**：服务以 `asms2-vps` 非 root 运行，**读不了** `/etc/letsencrypt/live/` 下 root 权限私钥（前端弹窗示例也已改为正确路径）。在 ACME 续期钩子（deploy hook）里把 `fullchain.pem` 和 `privkey.pem` 拷到 `/var/lib/asms2-vps/tls/` 并 `chown asms2-vps:asms2-vps`、权限 `0600`，再把 `ASMS_VPS_TLS_*` 指过去，`sudo systemctl restart asms2-vps-agent` 一次即可。之后续期后点一次「同步配置到 VPS」会自动原子热加载证书文件，无需重启。改 `env` 里的证书**路径**仍需重启。不配入站证书只影响**入站** STARTTLS 支持，不影响出站向对端发起 STARTTLS。

### 4.3 HTTPS 反向代理与防火墙

用 Caddy（自动签证书）反代到本地 8080 即可：

```caddy
mail-api.example.com {
    reverse_proxy 127.0.0.1:8080
}
```

网络与 DNS 准备：

- 防火墙 / 云安全组放行**入站 TCP 25**，并确认云厂商放行**出站 TCP 25**。
- VPS 的 `publicHostname`（如 `mail.example.com`）添加 **A / AAAA** 记录指向本机 IP。
- 在 IP 所属机房控制台把 **PTR（反向 DNS）** 设为同一个 `publicHostname`。
- 确保 VPS 开启 NTP 时间同步：Webhook 签名时间戳容差 ±300 秒，时钟偏差超 5 分钟会导致主程序返回 401（Go 会在 TTL 内持续重试，校时后活动队列自动恢复，已进死信的需 `replay-dead`）。

## 5. 在 asms2 后台接入

后台已内置完整可视化配置文档（组件 `src/components/admin/providers/guide/`），管理员不需要离开后台翻仓库文档即可看到本节的完整步骤、环境变量表、Caddy/Nginx 配置、证书权限命令与第 8 节排障矩阵：

- **发信服务**页顶部「配置文档」按钮：打开指南弹窗，顶部可切换任意服务商类型。
- 服务商卡片上的「配置指南」按钮：直接定位到该卡片类型（VPS 会自动把已填的 `apiBaseUrl` 与 `publicHostname` 预填进文档命令示例）。
- 「添加服务商」「编辑服务商」「新建 Webhook 端点」弹窗内的「配置指南」入口：弹窗叠层打开，不会丢失外层表单草稿。
- VPS「部署与同步」弹窗里「VPS 部署指引」右侧的「查看完整 VPS 部署与排障文档」按钮。

接入步骤摘要：

1. **发信服务 → 添加服务商 → 选 `VPS 自建（Go Agent）`**：
   - API Base URL 填 `https://mail-api.example.com`；API Key 填 `/etc/asms2-vps/env` 里的 `ASMS_VPS_API_TOKEN`。
   - 保存后会自动弹出 **部署与同步** 弹窗（之后也能点卡片上的「部署与同步」重开）。
2. 在弹窗里选或新建一个收件 Webhook 端点，填 `publicHostname`，点 **同步配置到 VPS**：
   - 主程序取「站点信息」的站点 URL（未配置则取 `BETTER_AUTH_URL`）拼出 `https://<站点>/api/webhooks/vps/<endpointId>`。**站点 URL 非本机回环时必须 `https`**，否则拒绝同步（非回环明文 `http` 回调在 Go 侧同样会被 400 拒绝）。
   - 连同端点签名密钥、`publicHostname` 和当前绑定在该服务商下 `status !== 'disabled'` 的域名列表通过 `PUT /v1/config` 推给 Go，并写入 `externalAccountId`。
   - 弹窗里同步前展示的回调 URL 是按当前浏览器访问地址拼出的**预览**（预览下方有提示文案）；实际推送用服务端站点 URL，同步成功后弹窗展示真实推送地址。
3. **域名管理 → 添加域名**：保存时主程序调 Go `POST /v1/domains`：
   - Go 生成 RSA-2048 DKIM 密钥对并返回 `MX`（指向 `publicHostname`）、`SPF`（`v=spf1 mx ~all`）、`DKIM`（`asms._domainkey.<域名>`）、`DMARC`（`v=DMARC1; p=none`）四条记录。
   - **创建域名会自动把该域加入 Go 当前白名单 `dyn.Domains`**，无需再手动同步才能收信；后续改端点密钥或调整绑定域名后仍建议点一次「同步配置到 VPS」收敛白名单。
   - 在主程序把域名状态改为 **`disabled`** 时，会调用 `setDomainEnabled`（Go `PATCH /v1/domains/{domain}` `{disabled:true}`）立即从白名单移除；改回非 `disabled` 状态则恢复加入白名单。服务商接口返回 404（Agent 侧已无此域）按幂等处理，不阻塞主程序状态变更。
   - 在后台**删除域名**（无邮箱引用且通过冲突检查后）会先调用 `deleteDomain`（Go `DELETE /v1/domains/{domain}`）删除 Agent 上的域名文件与 DKIM 私钥并移出白名单，成功后再删本地 DB——不会在 VPS 留下孤儿域名继续收信，也不会再被「域名发现/导入」误导入回来。
   - 同步配置 `PUT /v1/config` 全量替换 `dyn.Domains`；以后改端点密钥或调整绑定域名，点一次「同步配置到 VPS」即可收敛白名单。旧版本数据目录首次升级启动时会把当时已存在的 `domains/*.json` 一次性并入白名单（`allowlistInitialized` 标记只执行一次，之后被停用/移除的域名重启不会复活）。
4. 发布 DNS 后在域名卡片点 **验证**（或「域名发现/导入」）：
   - 主程序依次调 `POST /v1/domains/{domain}/verify` 与 `GET /v1/domains/{domain}`。
   - Go **并行**发起 MX、根域 TXT（SPF）、DKIM TXT、DMARC TXT 四项查询（共享 12s 总超时，避免前序查询超时传染后续查询）；`MX` 包含 `publicHostname`、SPF 首字段 `v=spf1`、DKIM 含当前公钥 `p=` 值即 `verified`，DMARC 单独展示不阻塞。验证期间域名若被删除返回 404，不会把已删文件重新写回。

## 6. 协议与数据处理细节

### 6.1 主程序 → Go HTTP API

错误统一为 `{"error":{"code":"...","message":"..."}}`。除 `/healthz` 外全部要求 Bearer 鉴权（鉴权失败限流见上）。

- `GET /healthz`：无需鉴权，返回 `{"ok":true}`。
- `GET /v1/status`：队列、死信、年龄与最近错误指标。
- `PUT /v1/config`：见上节载荷。
- `POST /v1/send`：请求体为 `OutboundMessage`（`from`/`to`/`cc`/`bcc`/`replyTo`/`subject`/`html`/`text`/`headers`/`attachments`/`idempotencyKey`）。HTTP body 上限 40MB。
  - 校验：`idempotencyKey` 非空、不含空白字符且 ≤512 字节；`from` 和所有收件人地址必须 `mail.ParseAddress` 严格解析成功、不含 CR/LF/尖括号注入、域名通过 `ValidHostname`；自定义 header key 必须匹配 token 字符正则且不允许覆盖 `From/To/Bcc/Subject/Message-ID/Content-Type/DKIM-Signature` 等传输关键头。校验失败统一返回 `400 send_rejected`（不入队）。
  - 发件域必须在当前白名单 `dyn.Domains` 内且有本机 DKIM 私钥。
  - 幂等：相同 `idempotencyKey` 重复请求（含并发请求，锁内二次检查）直接返回首次创建的 `id`，不重复发信；传入不同内容配同一幂等键同样返回首个任务，请勿复用键发不同邮件。
  - 落盘后回 `202 {"id":"vps_<24hex>","status":"queued"}`。
- `GET /v1/domains`：返回 `{"domains":[{id,hostname,status,disabled,records}]}`。
- `POST /v1/domains`：body `{"hostname":"..."}`，幂等复用已存在域名并把域名加回白名单；RSA 密钥生成在全局锁外执行。
- `GET /v1/domains/{hostname}`：读取域名详情（先 `ValidHostname` 校验，非法域名或路径穿越尝试返回 `400 invalid_domain`，不存在返回 `404 domain_not_found`）。
- `PATCH /v1/domains/{hostname}`：body `{"disabled":true|false}`，更新 `dyn.Domains` 白名单并原子落盘。
- `DELETE /v1/domains/{hostname}`：移出白名单并删除域名 JSON 与 DKIM 私钥，幂等返回 `{"ok":true}`。
- `POST /v1/domains/{hostname}/verify`：并行 DNS 验证并返回最新域名记录。
- `POST /v1/webhooks/replay-dead`：把死信目录 `webhooks-dead/` 下可解析的任务重置 `CreatedAt/Attempts/NextAttemptAt/LastError` 后移回 `webhooks/` 并立即唤醒推送，返回 `{"ok":true,"replayed":N}`。

### 6.2 域名与地址格式校验

- `ValidHostname` 按 RFC 1123 逐 label 校验：每段 1–63 位 `[a-z0-9-]` 且首尾必须是字母数字；总长度 ≤253；至少两段；TLD 为 ≥2 位纯字母或 `xn--` 开头的 punycode（≥5 字符）。主程序 `createDomainSchema` 与 `syncVpsSchema` 使用同一套 `isValidMailHostname` 规则。连续点 `a..b.com`、标签首/尾连字符 `a.-b.com` 等都会被拒绝。
- MIME 结构：纯文本/HTML 或 `multipart/alternative`；带 `Content-ID` 且存在 HTML 正文的附件作为内联资源放进 **`multipart/related`**（`Content-Disposition: inline`），普通附件放外层 **`multipart/mixed`**；文件名/显示名非 ASCII 用 RFC 2047 Q 编码；`Bcc` 只进信封不进 MIME 头；DKIM `relaxed/relaxed` + `rsa-sha256` 带时间戳签名。

### 6.3 发件投递、DNS 判定与状态事件

- Webhook worker 与 Outbound worker **独立循环**（各自 3s ticker + 入队立即唤醒 channel），互不阻塞。队列选择依赖内存索引，不再每 3 秒全目录读盘反序列化。出站每次触发非阻塞派发最多 16 个到期任务（在途含等信号量任务上限 64，超出下轮再领），常驻并发信号量上限 4，不按批 `wg.Wait()`，单个慢 MX 不会卡住后续新入队邮件；进程退出时会等待在途出站任务收尾。Webhook 单批 32 个、并发上限 8。
- 出站超时与取消：单任务整体超时 10 分钟、单次 MX 尝试 3 分钟、TCP 拨号 20s、SMTP 命令 60s、`DATA` 提交 120s；通过 `context.AfterFunc` 监听 `ctx` 取消立即关闭底层 socket（规避 go-smtp 每条命令后清零 deadline 导致关机卡住）。
- DNS 与 MX 规则：
  - 先查 `MX` 按优先级排序尝试；显式 **`MX = .`（Null MX，RFC 7505）** → 该域全部 pending 收件人立即标记 `bounced`（原因记 Null MX），不回退 A、不空等 24 小时。
  - 仅 `IsNotFound`（NXDOMAIN/无 MX 记录）或明确空 MX 结果才按 RFC 5321 §5.1 回退域名本身 A/AAAA 投递；DNS 超时/SERVFAIL 等临时错误**不回退 A**，保留 `pending` 按退避重试（避免误投到非邮件服务器 IP）。
- 出站 MX 目标校验：解析 MX 主机 IP 后只保留公网地址（拒绝回环、RFC1918/ULA、链路本地、组播、`0.0.0.0/8`、CGNAT `100.64.0.0/10`、基准测试段 `198.18.0.0/15` 及 IPv6 `fec0::/10`，含 IPv4-mapped 地址归一），并直接用校验过的 `IP:port` 拨号避免 DNS rebinding TOCTOU；最多尝试 3 个公网 IP 且仅在建立会话（`MAIL` 前）失败时切换。非公网目标按临时失败退避重试，修正 DNS 后可在 24h 窗口内恢复。
- 出站 STARTTLS：在已拨号的同一条 TCP 上直接完成 banner/EHLO/STARTTLS/TLS 握手与加密后 EHLO（`NewClientStartTLS`，省掉旧实现先探测再重连的多余连接与往返）。仅当服务端**未声明** `STARTTLS` 扩展时才关闭原连接并在全新 TCP 上明文投递；证书校验失败、TLS 握手失败、`STARTTLS` 命令被拒或加密后 EHLO 失败一律返回临时错误退避重试，**绝不降级明文**（防 MITM 伪造证书或阻断加密触发降级）。
- 出站状态映射：
  - `RCPT` 阶段 5xx → 对应收件人 `bounced`；若所有收件人均被 5xx 拒收则终态 `bounced`。
  - `MAIL FROM` 或 `DATA` 阶段 5xx（发件域被拒、内容/策略拦截）→ 剩余 pending 收件人标记 **`failed`** 并记录原因（不再误标收件人 `bounced`）。
  - 部分成功部分失败时终态优先级 `bounced`（`bounced>0`）> `failed`（`failed>0`）> `delivered`；终态 `reason` 带 `投递汇总：送达 X，退信 Y，失败 Z` 明细与最后错误摘要，同时写 journald 日志。
  - 4xx / 网络超时退避：`1m、5m、15m、30m、1h` 封顶，最多 24 次或 24 小时，耗尽后把剩余 `pending` 标 `failed`（已有永久退信则终态 `bounced`）。
  - 远端 250 收下后先持久化该收件人 `delivered` 再处理下一域/MX；`finishOutboundJob` 先把终态写入 `job.json`（之后进程退出也不会重发邮件），再删 `.eml` 并入队状态 Webhook；若入队 Webhook 失败，`statusNotified=false` 由队列补发状态 Webhook（退避 30s 后重试），期间不会触碰 `.eml` 或重发邮件。

### 6.4 入站 SMTP、退信识别与 Webhook 载荷

- 入站限制：原始邮件上限 **3.5 MB**，超限（含 go-smtp `ErrDataTooLarge`、边界刚好读满以及超长行错误）在 `DATA` 阶段返回 **`552 Message exceeds size limit`** 永久拒绝，发件 MTA 不会重试。本地写盘失败或 Webhook 活动队列超磁盘预算时返回 `451 Local spool unavailable`（临时失败，让发件方稍后重试）。
- 单封最多 100 个 RCPT（`452 Too many recipients`），只处理公网投递，不开放 SMTP AUTH（`AllowInsecureAuth=false`）。
- **VERP 退信判定规则**（发往 `bounces+vps_<24hex>@<domain>` 的邮件，`local-part` 严格匹配 `^vps_[0-9a-f]{24}$` 才解析 jobID）：
  - 先排除 `Auto-Submitted: auto-replied`（RFC 3834 自动回复绝不判为退信）；
  - 识别 `Content-Type: message/delivery-status` 或 `multipart/report` 内 `message/delivery-status` 部件的 `Action`/`Status` 头块（兼容 `multipart.Reader` 剥掉末尾 CRLF 导致最后一块在 EOF 返回 `(hdr, io.EOF)` 的情况）：`Action: failed`（忽略 `Action: delayed`）或 `Status` 以 `5.` 开头 → 判为永久退信，推 `status=bounced`（`reason: 收到远程 MX DSN 永久退信报告`），不作为用户来信推送；
  - 非标准退信兜底：仅当 **envelope `MAIL FROM` 为空** 且带 `X-Failed-Recipients` 或主题含明确退信关键词（`undeliver`/`delivery status`/`mail delivery failed`/`delivery failure`/`returned mail`/`退信`）才判为退信（非空 envelope sender 即使伪造 `X-Failed-Recipients` 也不会触发退信）；
  - **不符合上述退信特征的消息**（OOO 休假自动回复、人工回复 `Return-Path`、发给 bounce 地址的垃圾邮件）按普通入站推 `type=inbound`（收件人包含该 `bounces+` 地址），既不伪造 `bounced` 也不吞掉正文。若主程序无此本地邮箱则记入 `unrouted_message` 可排查。
  - 同一封信混有普通收件人和 bounce 收件人时，两类分别处理；退信状态 Webhook 与入站 Webhook 各自独立落盘。

入站 Webhook 载荷与 Standard Webhooks 签名：

- 头：`webhook-id`（`evt_<32hex>`，重试不变）、`webhook-timestamp`（每次尝试当前秒级时间戳）、`webhook-signature`（`v1,<base64 HMAC-SHA256>`，签名串 `${webhook-id}.${webhook-timestamp}.${rawBody}`，密钥为端点 `signingSecret` 原文 UTF-8）。
- `inbound` body：`{"version":1,"type":"inbound","from":"...","to":["..."],"raw":"<base64 MIME>","receivedAt":"...RFC3339..."}`。主程序 `verifyWebhook` 验签后用 `postal-mime` 解析，HTML 入库前 `sanitizeEmailHtml()`，附件转 `inlineBase64` 交 `storeInlineAttachments`。
- `status` body：`{"version":1,"type":"status","providerMessageId":"vps_...","status":"delivered|bounced|failed","reason":"..."}`（`reason` 按 rune 截断到最多 1000 字符，不切坏 UTF-8）。主程序按 `(providerConfigId, providerMessageId)` 匹配出站消息并按单向 rank（`delivered` 2、`bounced/failed` 3）推进状态。
- `inbound` 的 `providerMessageId` 取 `sha256(信封From小写 + '\0' + 排序去重后信封To小写以'\0'连接 + '\0' + 原始MIME字节)` 前 40 位（`vps_<40hex>`）。**不能只用 MIME `Message-ID`**：同一封群发邮件在不同 SMTP 会话分别投递给不同本站收件人（或发件方重发/伪造同 `Message-ID` 不同正文的邮件）时 `Message-ID` 相同，会撞 `(providerConfigId, providerMessageId)` 幂等唯一键导致后到的邮件被当重复丢弃。改为信封+正文字节哈希后：同一 spool 重投或发件 MTA 未收到 250 后的原样重发哈希一致（幂等去重），而收件人集合或正文任一不同即为不同投递。Webhook 事件仍按 `(endpointId, webhook-id)` 去重。

### 6.5 Webhook 重试分级与死信策略（避免磁盘无限膨胀）

`webhooks/<eventId>.json` 只在收到 HTTP `2xx` 时删除，其余按下面规则分级处理（失败日志均写 journald，含 eventID、状态码、重试次数、下次重试间隔与脱敏错误摘要）：

| 结果                                               | 处理策略                                                                                                    | 原因                                                                                                                     |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `2xx`                                              | 删除任务文件并从内存索引移除；当活动队列无失败项时清空 `lastWebhookError`；重试后成功打恢复日志             | 已送达                                                                                                                   |
| `400` / `413` / `422`                              | **立即转入 `webhooks-dead/` 死信目录**，不再自动重试                                                        | 主程序明确返回的不可自愈错误（载荷解析失败/编码非法/版本不支持/超限）。主程序对 400 的设计语义就是「避免服务商无限重试」 |
| `401` / `403` / `404`                              | 退避重试（15s→30s→1m→3m→10m 封顶）；自任务 `CreatedAt` 起最长保留 **72 小时 TTL**，超期转死信               | 密钥轮换或端点误停用常可通过改回配置/重新同步自愈，保留补投窗口同时防止无限堆积                                          |
| `408` / `425` / `429` / `5xx` / 网络超时与连接错误 | 同上退避重试（遇到 `Retry-After` 头时取 `max(常规退避, Retry-After)`，上限 3600s）；受同一 **72h TTL** 限制 | 限流、网关抖动或主程序短暂不可用，恢复后可自动补入                                                                       |
| 被拦截的 3xx 重定向（跨 host 或非回环明文 http）   | 立即转死信                                                                                                  | 安全策略拒绝向非预期主机/明文地址投递邮件原文                                                                            |
| `webhook` 尚未配置                                 | 30s 起按退避重试，同样受 72h TTL 约束                                                                       | 首次部署未及时同步配置时给出补配窗口                                                                                     |

补充保障：

- 死信写入失败（如磁盘故障）不会丢任务，会落回活动队列 10 分钟后重试。
- 进程停机导致 HTTP 请求因 `ctx` 取消中断时，不写额外失败计数，任务文件原样留在磁盘供下次启动直接重试。
- 主程序 Webhook 路由对同一来源 IP 默认限流 `600 次/分钟`（`WEBHOOK_RATE_LIMIT` 可调）。大积压恢复补投时 Go 遇到 429 会自动退避并尊重 `Retry-After`，不会丢邮件，但排空前请确认磁盘预算充足。
- 重放方式：后台「同步配置到 VPS」修好密钥后，调用 `POST /v1/webhooks/replay-dead`（带 Bearer）。接口会重置 TTL/退避并立即唤醒 worker（保留原 `EventID` 由主程序去重保护）。

## 7. 已知限制

- **单封原始邮件上限 3.5MB**：超限 `552` 直接拒收不重投，发送方会收到永久退信。主程序自身发件限制（单附件 ≤10MB、附件最多 3 个、总计 ≤10MB）远小于 Go `POST /v1/send` 的 40MB HTTP 上限。
- **多信封收件人只入库到第一个可投递邮箱**：与全站 `ingestInbound` 规则一致（AGENTS.md §6）。不同于部分按收件人拆成多个事件的 API 服务商，公网 SMTP 常把多个 RCPT 放在同一封事务里投递，因此外部一封邮件同时发往本站多个邮箱时，第二位及之后的邮箱不会单独收到一封消息记录（地址仍保留在首封的 `to_json`）。对多人邮件列表/群发场景建议改用按收件人拆事件的服务商，或评估后续在 `ingestInbound` 做按收件人扇出（需同步调整全局幂等键维度，本次不改全局语义）。
- **直连 MX 送达率取决于运维**：必须配好 PTR、SPF、DKIM 并控制发信频率；未预热 IP 高频外发容易进垃圾箱或被限流（4xx 自动排队重试）。
- **入站 AUTH 不开放**：25 端口只接受外部 MTA 投递，不支持客户端登录代发；主程序发件走 HTTPS 管理 API。
- **无 `getInbound` 回查**：正文只在入站 Webhook 推一次；Go 侧队列（含死信）文件被人为删除后无法补拉。`/var/lib/asms2-vps`（含 DKIM 私钥、配置与队列）建议纳入定期备份。
- **死信重放依赖管理员触发**：`400/413/422` 与超过 72h TTL 的任务不会自动回队列，需先修复根因（如域名/端点配置）再调 `replay-dead`。若根因是载荷本身永远 400，重放后仍会在一轮推送后再次进死信（不会无限循环）。
- **入站 220 banner 域名与热更新**：`publicHostname` 更新后出站 `EHLO` 立即使用新域名；go-smtp 只在建连 banner 里打印固定 `Server.Domain`（为避免数据竞争不做无锁写），因此入站 banner 文案域名在进程重启后更新，属纯展示字段不影响 SPF/DKIM 或投递。
- **附件下载与对象存储**：附件元数据先入库，开启附件存储后按现有策略转存 S3；`Content-ID` 字段随附件元数据保存。
- **DKIM selector 固定为 `asms`**：域名被删除时 DKIM 私钥一并删除，之后**重新添加同一域名会生成全新 DKIM 密钥对**，必须同步更新 DNS 里的 DKIM TXT 再点验证。数据目录 `/var/lib/asms2-vps` 建议纳入备份（含私钥与队列），权限保持严格。

## 8. 排查

| 现象                                              | 排查                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 后台添加服务商报「API Base URL 必须使用 https」   | 生产模式 `normalizeApiBaseUrl` 强制公网 HTTPS；先在 VPS 配 Caddy/Nginx 证书反代到 `127.0.0.1:8080`                                                                                                                                                                                               |
| 「同步配置到 VPS」失败：站点 URL 非 https         | 站点 URL / `BETTER_AUTH_URL` 非回环地址必须是 HTTPS；非本机回环 `http://` 回调会被主程序和 Go 双重拒绝                                                                                                                                                                                           |
| 「同步配置到 VPS」失败：返回 400 / 429            | 400 看具体 message（`version`、域名格式、`webhookUrl` 安全限制）；429 表示 1 分钟内该来源 IP 鉴权失败超 20 次，等 `Retry-After` 后重试                                                                                                                                                           |
| 「同步配置到 VPS」失败：502 或连接超时            | 用 `curl -H "Authorization: Bearer <token>" https://<api地址>/v1/status` 测连通与 Token；看 Go 返回的 `error.message` 与 journald 日志                                                                                                                                                           |
| 「添加域名」报 publicHostname 未配置              | 先回「部署与同步」填好 `publicHostname` 点同步，再添加域名                                                                                                                                                                                                                                       |
| 域名验证一直 pending                              | 展开记录看每条 `status`：确认 MX 指向 `publicHostname`、DKIM TXT 完整（DNS 控制台把长 TXT 分段属正常，`LookupTXT` 自动拼接）、SPF 首条以 `v=spf1` 开头；DNS 刚改等 TTL 生效                                                                                                                      |
| 外部来信没收到                                    | `dig MX 域名` 是否指向 `publicHostname`；云安全组入站 25 是否放行；**`journalctl -u asms2-vps-agent` 会记录 `RCPT 554 拒绝（域名不在白名单）`**（域名已停用或解绑）；在后台「未路由邮件」里查是否因未知别名或 `receivingEnabled=false` 被记 unrouted                                             |
| 已停用/删除的域名仍在收信或还在 Go 列表           | 确认主程序域名状态已更新且调用了服务商接口（停用调 `PATCH`、删除调 `DELETE`）；或重新点一次「同步配置到 VPS」收敛 `dyn.Domains`；查看 Go 日志里 `[domain] 已停用/已删除` 记录。注意删除后重新添加会生成新 DKIM 密钥                                                                              |
| 发件状态是 `failed` 而不是 `bounced`              | 新语义：`MAIL FROM` 域名被拒或 `DATA` 内容/策略被 5xx 拦截记 `failed`（不是收件人地址无效）；查看日志与 `/v1/status` 的 `lastOutboundError`、终态 `reason` 汇总；检查发件域 SPF 与内容合规性                                                                                                     |
| 已成功 `delivered` 的邮件后来显示 `bounced`       | 现在只有收到真实 DSN（`Action: failed` 或 5.x 状态）才会把 `delivered` 推为 `bounced`；OOO 自动回复已不会误触发。可在 `journalctl -u asms2-vps-agent` 查 `[bounce] 已记录 DSN 退信` 确认时间点                                                                                                   |
| 大附件来信被拒（发件方收到 552）                  | 原始 MIME 超过 3.5MB 或行超长，Go 在 `DATA` 回 `552 Message exceeds size limit`（永久退信，不再像旧版误回 451 反复重投）                                                                                                                                                                         |
| 发件状态一直 `sent` 后变 `failed`                 | 查 `/v1/status` 的 `outboundQueued` 是否积压；查云厂商是否封出站 25；查目标域 MX（临时 DNS 失败不乱投 A 记录，会退避重试；Null MX 直接退信）；看 PTR 和 DKIM                                                                                                                                     |
| Webhook 持续失败或发现 `webhookDead > 0`          | 查 `journalctl -u asms2-vps-agent` 中的 `[webhook] 投递失败/转入死信` 与 `/v1/status` 的 `lastWebhookError`、`webhookDead`。401 多为端点密钥改过未重新同步：同步后 72h TTL 内活动队列自动补投；已进死信的任务调 `POST /v1/webhooks/replay-dead` 重放；400 载荷非法会立即进死信，需检查解析后重放 |
| 入站偶发 `421 Too many concurrent connections`    | 触发了全局或单 IP SMTP 并发连接保护（默认 512 / 单 IP 32），发件方收到 421 会稍后重试；高并发场景可调大 `ASMS_VPS_SMTP_MAX_CONNS` / `ASMS_VPS_SMTP_MAX_PER_IP`                                                                                                                                   |
| 重启 Agent 后 `lastWebhookError` 非空但队列在消化 | `lastWebhookError` 启动时会从仍在活动队列中带错误的任务恢复，队列全部推送成功后自动清空；`lastOutboundError` 为最近一次出站错误参考，以 `outboundQueued` 与终态日志为准                                                                                                                          |
| 查不到某个已完成很久的幂等键对应任务              | 完成超过 7 天的幂等墓碑会被后台自动清理（基于 `completedAt`）；超过保留期再用同一 `idempotencyKey` 调用会视为新请求，请勿跨天用同键补发                                                                                                                                                          |

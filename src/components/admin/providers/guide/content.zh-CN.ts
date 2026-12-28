import type { ProviderGuideMap } from './types'
import {
  VPS_ENV_EXAMPLE,
  VPS_NGINX_SNIPPET,
  VPS_TLS_COPY_COMMANDS,
  caddySnippet,
  vpsInstallCommand,
  vpsOpsCommands,
} from './snippets'

export const zhCNGuides: ProviderGuideMap = {
  vps: {
    kind: 'vps',
    title: 'VPS 自建（Go Agent）配置指南',
    summary:
      '在一台自有 VPS 上运行 Go 邮件网关（agent/ 目录编译产物）：asms2 通过 HTTPS 管理 API 让 VPS 直接投递出站邮件；外部来信由 VPS 监听 25 端口 SMTP 接收，再通过带 Standard Webhooks 签名的回调 POST 回 asms2。适合想要零按量发信费、掌控域名信誉与自建 MX 的场景。',
    capabilities: ['支持发件', '支持收件', '支持域名 API', '自动验证 DNS', '需自建 HTTPS 反代'],
    sections: [
      {
        id: 'architecture-keys',
        title: '先看懂：架构与三套凭证的区别',
        blocks: [
          {
            type: 'p',
            text: '整个链路分两条方向相反的通道，配置时最容易混淆的就是「服务商 API Key」和「Webhook 签名密钥」，它们是两把完全不同的钥匙：',
          },
          {
            type: 'table',
            headers: ['名称', '方向与用途', '在哪里填写'],
            rows: [
              [
                'Agent API Token（`ASMS_VPS_API_TOKEN`）',
                'asms2 → VPS：调用发信、域名管理等 HTTP API 的 Bearer Token',
                '服务商表单里的 **API Key**，值必须与 VPS `/etc/asms2-vps/env` 中的 `ASMS_VPS_API_TOKEN` 一致',
              ],
              [
                'Webhook 签名密钥（随机 ≥8 位）',
                'VPS → asms2：Go Agent 给回调请求签 HMAC 签名（`webhook-id` / `webhook-timestamp` / `webhook-signature`）',
                '只在后台「部署与同步」里创建/选择端点时生成；**点同步时由服务端自动经 HTTPS 推给 VPS**，不需要手动写进 VPS 配置文件',
              ],
              [
                '邮件主机名（`publicHostname`）',
                '出站 `EHLO` 名称、入站 MX 指向目标、证书 CN、反向解析目标',
                '「部署与同步」弹窗里的「VPS 邮件主机名」，例如 `mail.example.com`',
              ],
            ],
          },
          {
            type: 'list',
            items: [
              '主程序 → Go：`apiBaseUrl` 必须是公网可达的 **HTTPS** 地址（生产环境强制校验 https），请求带 `Authorization: Bearer <API Key>`，管理 API 禁止 3xx 跳转。',
              'Go → 主程序：回调地址为 `{origin}/api/webhooks/vps/<endpointId>`，载荷带 `version: 1`，类型为 `inbound`（原始 MIME base64）或 `status`（`sent` / `delivered` / `bounced` / `failed`）。',
              '入站正文随 Webhook **一次性推送**，Go 不提供按 ID 回查正文的接口；原始邮件在 Agent 落盘队列里持久化并自动重试。',
            ],
          },
        ],
      },
      {
        id: 'prerequisites',
        title: '准备条件：VPS、端口、DNS 与反向解析（先做这步）',
        blocks: [
          {
            type: 'list',
            items: [
              '**系统要求**：Linux（`amd64` 或 `arm64`）、`systemd`、`root` 或 `sudo` 权限；需要 `curl` 和 `sha256sum`（校验安装包完整性）。',
              '**公网 IP 与域名**：准备一个不和其他企业邮箱抢 MX 的域名或独立子域；另给 Agent API 准备一个子域（如 `mail-api.example.com`）解析到 VPS IP。',
              '**PTR（反向 DNS）**：到 VPS / 机房服务商控制台把服务器 IP 的 PTR 记录设为 `publicHostname`（例如 `mail.example.com`），并与 `publicHostname` 的 A/AAAA 记录互相对应。PTR 不配好，主流邮箱（Gmail / Outlook）很容易拒收或进垃圾箱。',
              '**时间同步**：确保 VPS 开启 NTP 校时。Webhook 签名时间戳容差为 ±300 秒，时钟偏差超过 5 分钟会导致主程序返回 401，队列持续重试。',
              '**本站 HTTPS**：「站点信息」里的站点 URL（或环境变量 `BETTER_AUTH_URL`）非本机回环时必须为 `https://`，否则「同步配置到 VPS」会被拒绝。',
            ],
          },
          {
            type: 'callout',
            tone: 'warning',
            text: '**25 端口是最大的坑**：① 云安全组 / 防火墙必须放行**入站 TCP 25** 才能收到外部来信；② 许多云厂商（AWS、GCP、Azure、阿里云、腾讯云等）默认封禁**出站 TCP 25**，必须提交工单申请解封，否则邮件能收不能发（出站任务一直排队重试）。不要用「25 端口开放检测只测了入站」代替出站验证。',
          },
        ],
      },
      {
        id: 'install',
        title: '第一步：在 VPS 上安装 Go Agent',
        blocks: [
          {
            type: 'p',
            text: '以下命令从 GitHub Release 下载安装包并先校验 SHA256，再执行包内 `install.sh`（x86_64 服务器选 amd64，ARM 服务器如 Oracle ARM 选 arm64）：',
          },
          {
            type: 'code',
            label: 'linux/amd64（常见 x86 云服务器）',
            code: vpsInstallCommand('amd64'),
          },
          {
            type: 'code',
            label: 'linux/arm64（ARM64 服务器）',
            code: vpsInstallCommand('arm64'),
          },
          {
            type: 'p',
            text: '`install.sh` 会自动完成这些事：',
          },
          {
            type: 'list',
            items: [
              '创建非特权系统用户 `asms2-vps` 与数据目录 `/var/lib/asms2-vps`（含 DKIM 私钥与队列，权限 `0700`）。',
              '写入 `/etc/asms2-vps/config.json`（`0640 root:asms2-vps`）与 `/etc/asms2-vps/env`（`0600`）。**首次安装会生成一个 64 位十六进制的 `ASMS_VPS_API_TOKEN` 并在终端打印一次，同时写入 `env` 文件**；重复执行 `install.sh` 不会覆盖已有 token。',
              '安装并启动 `asms2-vps-agent.service`，默认 HTTP 管理 API 监听 `127.0.0.1:8080`，入站 SMTP 监听 `:25`（通过 `CAP_NET_BIND_SERVICE` 允许非 root 绑定 25 端口），并启用 `ProtectSystem=strict` 等 systemd 沙箱加固。',
            ],
          },
          {
            type: 'code',
            label: '查看首次安装生成的 API Token（填后台 API Key 用）',
            code: 'sudo grep ASMS_VPS_API_TOKEN /etc/asms2-vps/env',
          },
        ],
      },
      {
        id: 'env-proxy',
        title: '第二步：环境变量、HTTPS 反向代理与 TLS 证书',
        blocks: [
          {
            type: 'p',
            text: '管理 API 本身只监听明文 `127.0.0.1:8080`，必须由 Caddy 或 Nginx 提供公网 HTTPS 入口。先按需编辑 `/etc/asms2-vps/env`：',
          },
          {
            type: 'code',
            label: '/etc/asms2-vps/env 示例',
            code: VPS_ENV_EXAMPLE,
          },
          {
            type: 'table',
            headers: ['环境变量', '默认值', '说明'],
            rows: [
              ['`ASMS_VPS_API_TOKEN`', '必填', 'HTTP API Bearer Token，至少 8 位（建议 ≥24 位强随机）；不能通过 API 修改。连续鉴权失败会按来源 IP 限流（20 次/分钟 → HTTP 429）'],
              ['`ASMS_VPS_LISTEN`', '`127.0.0.1:8080`', '管理 API 监听地址，请保持回环地址并放在 HTTPS 反代之后'],
              ['`ASMS_VPS_SMTP_LISTEN`', '`:25`', '入站 SMTP 监听地址'],
              ['`ASMS_VPS_DATA_DIR`', '`/var/lib/asms2-vps`', '持久化目录（DKIM 密钥、队列、同步下来的配置）'],
              ['`ASMS_VPS_TLS_CERT` / `ASMS_VPS_TLS_KEY`', '空', '可选：入站 SMTP `STARTTLS` 证书/私钥路径（改变路径需重启服务）'],
              ['`ASMS_VPS_WEBHOOK_MAX_BYTES`', '`10737418240`（10 GiB）', 'Webhook 活动队列磁盘预算；写满时入站 `DATA` 回 `451` 让发件方稍后重试，避免撑爆磁盘'],
              ['`ASMS_VPS_SMTP_MAX_CONNS` / `_PER_IP`', '`512` / `32`', '入站 SMTP 全局 / 单 IP 并发连接上限，超限立即回 `421` 并关闭连接'],
              ['`ASMS_VPS_OUTBOUND_DISABLE_STARTTLS`', '空（false）', '设为 `true` 关闭出站机会型 STARTTLS（仅应急排障用，日常不建议）'],
            ],
          },
          {
            type: 'code',
            label: '方式 A：Caddy 反代（自动申请 HTTPS 证书，推荐）',
            code: caddySnippet('{apiBaseUrl}'),
          },
          {
            type: 'code',
            label: '方式 B：Nginx 反代（务必调大 client_max_body_size）',
            code: VPS_NGINX_SNIPPET,
          },
          {
            type: 'callout',
            tone: 'warning',
            text: '**入站 STARTTLS 证书权限坑**：服务以 `asms2-vps` 非 root 运行，**读不了** `/etc/letsencrypt/live/` 下的私钥。请把证书复制到 `/var/lib/asms2-vps/tls/` 并授权（见下方命令），再把 `env` 里的路径指过去并重启一次。之后在 ACME 续期 deploy hook 里重复复制命令，点一次后台「同步配置到 VPS」即可原子热加载新证书（改 `env` 里的路径才需要重启）。不配入站证书不影响出站邮件向对端发起 STARTTLS。',
          },
          {
            type: 'code',
            label: '复制证书到数据目录并授权',
            code: VPS_TLS_COPY_COMMANDS,
          },
        ],
      },
      {
        id: 'panel',
        title: '第三步：在 asms2 填写表单并「同步配置到 VPS」',
        blocks: [
          {
            type: 'steps',
            items: [
              {
                title: '填写「添加服务商」表单',
                text: '类型选 `VPS 自建（Go Agent）`；**API Base URL** 填反代后的公网 HTTPS 地址（如 `{apiBaseUrl}`，不要带尾部 `/` 以外的路径）；**API Key** 填 `/etc/asms2-vps/env` 里的 `ASMS_VPS_API_TOKEN`。保存后会自动弹出「部署与同步」。',
              },
              {
                title: '准备收件 Webhook 端点',
                text: '在「部署与同步」弹窗里，若没有端点则填名称和签名密钥（可点重新生成）创建端点。密钥至少 8 位，保存后由服务端加密保管。',
              },
              {
                title: '填写 publicHostname 并点击同步',
                text: '「VPS 邮件主机名」填前面配好 A 记录与 PTR 的 FQDN（如 `{publicHostname}`），点「同步配置到 VPS」。',
              },
              {
                title: '核对同步结果',
                text: '同步成功后弹窗会显示服务端实际推送的回调地址（`https://<站点域名>/api/webhooks/vps/<endpointId>`）。同步前显示的 URL 只是按当前浏览器地址拼接的预览，若你用的是内网地址访问后台，请以同步成功后的真实地址和「站点信息」里的站点 URL 为准。',
              },
            ],
          },
          {
            type: 'p',
            text: '点同步时，主程序会调用 Go Agent 的 `PUT /v1/config`，通过 HTTPS 一次性推送：回调地址 `webhookUrl`、Webhook 签名密钥 `webhookSecret`、`publicHostname` 以及当前绑定到该服务商下所有非 `disabled` 域名的白名单，同时把 `publicHostname` 记入服务商的 `externalAccountId`。',
          },
          {
            type: 'callout',
            tone: 'info',
            text: '以后如果重置了端点签名密钥、更换了域名绑定或想让域名白名单重新收敛，回到这个弹窗再点一次「同步配置到 VPS」即可。`webhookSecret` 不落前端页面，直接由服务端从加密存储解密后经 HTTPS 推给 Agent。',
          },
        ],
      },
      {
        id: 'domains',
        title: '第四步：添加域名、发布 DNS 并开启收发',
        blocks: [
          {
            type: 'steps',
            items: [
              {
                title: '在「域名管理」添加域名并绑定到本 VPS 服务商',
                text: '保存时主程序调用 Go `POST /v1/domains`。Go 会为域名生成 RSA-2048 DKIM 密钥对并返回 4 类记录（见下表）。**前提是你已经在「部署与同步」里同步过 `publicHostname`**，否则添加域名会报未配置 `publicHostname`。',
              },
              {
                title: '到 DNS 服务商发布记录',
                text: '建议用子域（如 `inbox.example.com`），避免覆盖根域已有企业邮箱 MX。',
              },
              {
                title: '点「验证」',
                text: '主程序调用 `POST /v1/domains/{domain}/verify` 并刷新域名详情。Go 并行查询 MX、SPF、DKIM、DMARC（共享 12s 总超时）；MX 包含 `publicHostname`、SPF 以 `v=spf1` 开头、DKIM 公钥匹配即视为 `verified`（DMARC 单独展示、不阻塞验证）。',
              },
              {
                title: '开启「接收邮件 / 发送邮件」',
                text: '验证通过后开启域名收发开关，发外部邮件测试投递状态与回信闭环。',
              },
            ],
          },
          {
            type: 'table',
            headers: ['记录类型', '主机名（Name）', '值（示例）', '作用'],
            rows: [
              [
                'MX',
                '`你的域名`（如 `inbox.example.com`）',
                '`{publicHostname}`（优先级 10）',
                '把该域名的外部来信投递到 VPS',
              ],
              [
                'TXT（SPF）',
                '`你的域名`',
                '`v=spf1 mx ~all`',
                '声明只有该域 MX 服务器可以代发',
              ],
              [
                'TXT（DKIM）',
                '`asms._domainkey.你的域名`',
                '以接口返回的长公钥字符串为准（`p=...`）',
                '出站邮件 DKIM 签名验证',
              ],
              [
                'TXT（DMARC）',
                '`_dmarc.你的域名`',
                '`v=DMARC1; p=none`（可后续收紧）',
                '声明 DMARC 策略与对齐',
              ],
            ],
          },
          {
            type: 'list',
            items: [
              '**反开放转发与白名单**：公网 25 端口只接受当前白名单 `dyn.Domains` 内域名的 `RCPT`，其他一律回 `554 Relay access denied`。在 asms2 创建域名会自动加入白名单；将域名改为 `disabled` 会调用 `PATCH` 移出白名单；删除域名会调用 `DELETE` 清理 Agent 上的域名文件与 DKIM 密钥。「同步配置到 VPS」会用当前未停用绑定域名**全量替换**白名单。',
              '**Catch-all 与路由**：白名单内域名按 catch-all 接收来信，具体投递给哪个邮箱由 asms2 按 `to` 匹配；不存在的地址或已过期别名会写入「未路由邮件」（`unrouted_message`），SMTP 层仍回 250 收信。',
              '**DKIM 不可恢复警告**：selector 固定为 `asms`；删除域名会一并删除 Agent 上的 DKIM 私钥，之后重新添加同一域名会生成**全新密钥对**，必须同步更新 DNS 里的 DKIM TXT 再点验证。',
            ],
          },
        ],
      },
      {
        id: 'ops',
        title: '运维排查命令与 Webhook 重试 / 死信机制',
        blocks: [
          {
            type: 'code',
            label: '常用运维命令（<token> 换成 ASMS_VPS_API_TOKEN）',
            code: vpsOpsCommands(),
          },
          {
            type: 'p',
            text: '`/v1/status` 关键字段：`publicHostname`、`webhookConfigured`、`domainCount`、`outboundQueued`（出站排队数）、`webhookPending`（待推回调数）、`webhookDead`（死信数）、`webhookOldestPendingSeconds`（最老待推任务年龄）、`lastWebhookError`、`lastOutboundError`。若队列全部推送成功，`lastWebhookError` 会自动清空。',
          },
          {
            type: 'table',
            headers: ['回调返回结果', 'Agent 的处理策略'],
            rows: [
              ['`2xx`', '推送成功，删除队列任务'],
              ['`400` / `413` / `422`', '视为不可恢复，立即移入死信目录 `webhooks-dead/`'],
              ['`401` / `403` / `404` / `408` / `425` / `429` / `5xx` / 网络错误', '退避重试（`15s → 30s → 1m → 3m → 10m` 封顶，遵守 `Retry-After` 最长 1h），最长重试 **72 小时**，超时转入死信'],
            ],
          },
          {
            type: 'p',
            text: '修复密钥或端点配置并重新同步后：仍在 72h 内的活动队列任务会自动补投；已进死信的任务调用上面的 `POST /v1/webhooks/replay-dead` 重放回活动队列（保留原 `webhook-id`，主程序按 `(endpointId, webhook-id)` 去重，重复重放不会重复入库）。',
          },
        ],
      },
      {
        id: 'troubleshooting',
        title: '常见问题速查与已知限制',
        blocks: [
          {
            type: 'table',
            headers: ['现象', '原因与处理方法'],
            rows: [
              ['报「API Base URL 必须使用 https」', '生产环境强制公网 HTTPS；先用 Caddy / Nginx 给 `127.0.0.1:8080` 配好证书反代再保存'],
              ['同步失败：站点 URL 非 https', '「站点信息」的站点 URL 或 `BETTER_AUTH_URL` 非本机回环地址时必须用 `https://`'],
              ['同步返回 400 / 429', '400 看返回的具体 message（域名格式、`version`、回调地址限制）；429 表示 1 分钟内该来源 IP 密码错超 20 次，按 `Retry-After` 稍后重试并核对 API Token'],
              ['同步 502 或连接超时', '用上方带 Token 的 `curl ... /v1/status` 测试连通性，确认 Caddy/Nginx 指向 `127.0.0.1:8080`、防火墙放行 443，并看 `journalctl` 日志'],
              ['添加域名报 `publicHostname` 未配置', '先在「部署与同步」填好 `publicHostname` 并点一次同步，再添加域名'],
              ['域名验证一直 `pending`', '展开 DNS 记录看每条的 `status`：MX 是否指向 `publicHostname`、DKIM TXT 是否完整（DNS 面板自动分段属正常）、SPF 首段是否 `v=spf1`；刚改 DNS 等 TTL 生效'],
              ['外部来信收不到', '`dig MX 你的域名` 检查指向；云安全组放行**入站 25**；看 `journalctl` 是否出现 `RCPT 554`（域名未加入白名单/已停用）；到后台「未路由邮件」查是否因邮箱不存在、`receivingEnabled=false` 或别名过期被判为未路由'],
              ['发件一直是 `sent` 后变 `failed` 或持续 `outboundQueued`', '检查云厂商**出站 TCP 25** 是否解封、`/v1/status` 的 `lastOutboundError`、目标域 MX 与 Null MX（`.` 直接退信）、PTR 与 SPF/DKIM 信誉。重试退避为 `1m, 5m, 15m, 30m, 1h`，最多 24 次或 24 小时'],
              ['状态显示 `failed` 而不是 `bounced`', '刻意区分的语义：收件人 RCPT 5xx 才是地址无效退信（`bounced`）；`MAIL FROM` 域名被拒或 `DATA` 内容/策略被 5xx 拦截记为 `failed`'],
              ['发件成功后（`delivered`）又收到 `bounced`', '只有收到真实 DSN 退信（RFC 3464 `Action: failed` 或 5.x 状态）才会更新为退信；休假自动回复（OOO）与垃圾回信不会误触发'],
              ['发现 `webhookDead > 0`', '查 `lastWebhookError` 和日志：401 多为端点密钥改过没同步 → 重新点同步；已进死信 → 执行 `replay-dead` 重放'],
              ['大附件来信对方收到 552 退信', '原始 MIME 超过 **3.5MB** 或单行超长时，Agent 在 `DATA` 阶段回 `552` 永久拒收（避免主程序 5,000,000 字符 Webhook 上限被 Base64 撑爆），不会重投'],
            ],
          },
          {
            type: 'list',
            items: [
              '**多收件人信封限制**：公网 SMTP 一封事务里多个 `RCPT TO` 只入库到第一个可投递的本站邮箱（其余地址保留在该邮件的 `to` 里）。群发/邮件列表场景建议选按收件人拆分事件的 API 服务商。',
              '**不支持客户端 SMTP AUTH**：25 端口只接受外部 MTA 投递，不提供账号密码登录代发；主程序发信走 HTTPS API。',
              '**备份**：`/var/lib/asms2-vps` 存有 DKIM 私钥、同步配置和未推完队列，删除队列文件后无法从主程序补拉正文，建议定期备份。',
            ],
          },
        ],
      },
    ],
  },

  resend: {
    kind: 'resend',
    title: 'Resend 接入指南',
    summary:
      '支持发件、收件、域名 API 与 Webhook 全链路，是接入最标准的服务商。收件 Webhook 只推元数据，正文由系统自动调用 Resend Receiving API 拉取。',
    capabilities: ['支持发件', '支持收件', '支持域名 API'],
    sections: [
      {
        id: 'fields',
        title: '字段填写与 API Key 权限',
        blocks: [
          {
            type: 'table',
            headers: ['表单字段', '填写说明'],
            rows: [
              ['类型 / 名称', '类型选 `Resend`，名称默认 `Resend`（自定义标签方便区分多个账号）'],
              ['API Key', 'Resend 控制台 → API Keys → Create API Key，形如 `re_...`。需要发件（`emails.send`）、收件读取与域名管理权限（用于自动建域名与验证）'],
              ['API Base URL', '一般**留空**用官方默认地址；自建代理网关才填写'],
              ['设为默认发件', '希望主程序优先用 Resend 发信时开启（同时会把其他服务商的默认发件关闭）'],
            ],
          },
          {
            type: 'p',
            text: '密钥保存后以 AES-256-GCM 加密存储，界面只显示末四位，不会回显完整明文。',
          },
        ],
      },
      {
        id: 'domain',
        title: '域名与 DNS 配置',
        blocks: [
          {
            type: 'steps',
            items: [
              {
                title: '添加域名',
                text: '在「域名管理 → 添加域名」选择本 Resend 服务商，系统会自动调用 Resend API 创建域名并返回 DNS 记录。',
              },
              {
                title: '发布 DNS',
                text: '按返回结果添加 SPF（TXT）、DKIM（`resend._domainkey.…` 的 CNAME）与收件 MX。建议用独立子域（如 `mail.example.com`），避免覆盖根域已有的企业邮箱 MX。',
              },
              {
                title: '验证并开启开关',
                text: '回到域名卡片点「验证」，状态变为 `verified` 后开启「发送邮件 / 接收邮件」。',
              },
            ],
          },
          {
            type: 'callout',
            tone: 'warning',
            text: '如果域名已经有 Google Workspace / M365 等企业邮 MX，**务必改用子域**，否则发布后整个域名的来信都会被改投到 Resend。',
          },
        ],
      },
      {
        id: 'webhook',
        title: 'Webhook 配置与验证闭环',
        blocks: [
          {
            type: 'steps',
            items: [
              {
                title: '在后台新建端点',
                text: '在「收件 Webhook → 新建端点」选择本 Resend 服务商。先复制弹窗里预生成的回调地址：`{origin}/api/webhooks/resend/<endpointId>`（关闭未保存不会保留）。',
              },
              {
                title: '在 Resend 创建 Webhook',
                text: 'Resend 控制台 → Webhooks → Add Webhook，粘贴回调 URL。必勾 `email.received`；建议同时勾 `email.sent`、`email.delivered`、`email.bounced`、`email.complained`、`email.failed`、`email.delivery_delayed`。',
              },
              {
                title: '回填签名密钥',
                text: '把 Resend 给出的 Signing Secret（形如 `whsec_...`）粘贴回后台端点的「签名密钥」并保存。验签采用 Svix（`svix-id` / `svix-timestamp` / `svix-signature`）。',
              },
            ],
          },
          {
            type: 'p',
            text: '最后用外部邮箱给站点内某个邮箱发一封信，约 20 秒内（列表轮询周期）在收件箱出现，再回复一封确认发件状态回写，即完成闭环。',
          },
        ],
      },
      {
        id: 'troubleshooting',
        title: '常见问题',
        blocks: [
          {
            type: 'list',
            items: [
              '**收不到信**：`dig MX 域名` 确认 MX 已指向 Resend 且 Resend 域名状态已 verified；检查后台端点是否启用、签名密钥是否填对（错误会返回 401）。',
              '**收到信但正文为空或解析失败**：API Key 缺少 Receiving 读取权限，导致后台回查 `/emails/receiving/{id}` 失败。',
              '**Webhook 401**：`whsec_` 密钥要原文粘贴；若刚重置密钥需同步更新后台端点。',
            ],
          },
        ],
      },
    ],
  },

  unitpost: {
    kind: 'unitpost',
    title: 'UnitPost 接入指南',
    summary:
      '支持发件、收件与域名 API。收件默认是关闭的，必须在 UnitPost 控制台（或 API）单独开启 Receiving 并发布独立 MX 记录。',
    capabilities: ['支持发件', '支持收件', '支持域名 API'],
    sections: [
      {
        id: 'fields',
        title: '字段填写',
        blocks: [
          {
            type: 'table',
            headers: ['表单字段', '填写说明'],
            rows: [
              ['API Key', 'UnitPost 控制台 → API Keys 创建，建议最小权限包含 `emails:send`、`emails:read`（回拉收件正文必需）、`domains:write`'],
              ['API Base URL', '可选，默认 `https://www.unitpost.com`；使用自建/代理地址时填写'],
            ],
          },
        ],
      },
      {
        id: 'domain',
        title: '域名、发信验证与开启 Receiving',
        blocks: [
          {
            type: 'steps',
            items: [
              {
                title: '在后台添加域名',
                text: '选择 UnitPost 服务商，自动调 `POST /api/v1/email/domains` 并返回 SPF / DKIM / MAIL FROM 记录，到 DNS 发布后点「验证」。域名状态为 `verified`（或 `degraded`）时可发信，`failed` 不可发。',
              },
              {
                title: '开启 Receiving',
                text: '去 UnitPost 控制台 → 域名 → Receiving 开启（或用 API `PATCH /api/v1/email/domains/{id}` 设 `capabilities.receiving = "enabled"`）。',
              },
              {
                title: '发布收件 MX 并复核',
                text: '把返回的 `receiving.record`（MX）发布到 DNS，回后台点「验证」确认 `receiving.status = verified`。后台域名 DNS 列表会合并显示该收件 MX。',
              },
            ],
          },
          {
            type: 'callout',
            tone: 'warning',
            text: 'UnitPost 建议为收件使用**独立子域**（如 `inbox.example.com`）。域名已有企业邮箱 MX 时不要开启 Receiving，否则所有来信会被改道。',
          },
        ],
      },
      {
        id: 'webhook',
        title: 'Webhook 配置（Svix）',
        blocks: [
          {
            type: 'steps',
            items: [
              {
                title: '后台新建端点并复制地址',
                text: '「收件 Webhook → 新建端点」选 UnitPost，复制预生成地址 `{origin}/api/webhooks/unitpost/<endpointId>`。',
              },
              {
                title: 'UnitPost 控制台建 Webhook',
                text: '订阅 `email.received`，以及 `email.sent` / `email.delivered` / `email.bounced` / `email.complained` / `email.failed` / `email.suppressed` / `email.delivery_delayed`。端点可选开启 `include_text` 会附带 64KB 纯文本，但本站仍以 `GET /email/received/{id}` 拉取的正文为准。',
              },
              {
                title: '回填签名密钥',
                text: '把端点详情里的 Svix Signing Secret（`whsec_...`）原文粘贴回后台保存。适配器同时兼容原文和 base64 解码后的 key。',
              },
            ],
          },
        ],
      },
      {
        id: 'troubleshooting',
        title: '常见问题',
        blocks: [
          {
            type: 'list',
            items: [
              'Webhook 用 `svix-id` / `svix-timestamp` / `svix-signature` 验签，时间窗 ±5 分钟，服务器时间要准。',
              '只收到入站事件却没有正文：检查 API Key 是否有 `emails:read` 权限。',
              '去重优先用 body 里的 `event_id`，没有时退回 `svix-id`。',
            ],
          },
        ],
      },
    ],
  },

  ahasend: {
    kind: 'ahasend',
    title: 'AhaSend 接入指南',
    summary:
      '欧盟区事务性邮件服务。除了 API Key 还必须填 Account ID（账号 UUID）。投递事件走 Webhooks，入站邮件走 Routes（`message.routing` 事件自带正文与附件）。',
    capabilities: ['支持发件', '支持收件', '支持域名 API', '需要 Account ID'],
    sections: [
      {
        id: 'fields',
        title: 'API Key 与 Account ID',
        blocks: [
          {
            type: 'table',
            headers: ['表单字段', '填写说明'],
            rows: [
              ['API Key', 'AhaSend 控制台 → API Keys → 创建 v2 Key，作用域至少包含 `messages:send:all`（或按域名 `messages:send:{domain}`）以及 `domains:read` / `domains:write`'],
              ['Account ID', '**必填**：AhaSend 控制台账号设置里的账号 UUID。AhaSend 接口路径是 `/v2/accounts/{account_id}/...`，没有 Account ID 无法调任何接口'],
              ['API Base URL', '可选，默认 `https://api.ahasend.com`'],
            ],
          },
        ],
      },
      {
        id: 'domain',
        title: '域名与收件 Routes',
        blocks: [
          {
            type: 'list',
            items: [
              '**发信域名**：后台添加域名后调 `POST /domains` 返回 `dns_records`，发布后点「验证」（调用 `check-dns`）。`dns_valid = true` 视为 `verified`，域名被暂停（`paused`）时不能发信。',
              '**收件 MX**：先把域名 MX 指向 AhaSend 控制台给出的主机名（同样建议独立子域）。',
              '**收件 Routes**：AhaSend 的入站必须在控制台 Routes → 新建路由，设置地址匹配模式（如 `*@inbox.example.com`），Webhook 目标填本站端点 URL，并打开「包含附件 / 头」选项，正文和附件才会出现在 payload 里。',
            ],
          },
        ],
      },
      {
        id: 'webhook',
        title: '两类密钥：Route Secret vs Webhook Secret',
        blocks: [
          {
            type: 'table',
            headers: ['用途', '来源', '密钥前缀', '事件'],
            rows: [
              ['接收外部来信（核心）', 'Routes 里配置的 Route secret', '`aha-rsec-...`', '`message.routing`（自带正文与附件）'],
              ['回写投递状态', '控制台 Webhooks 创建的端点 secret', '`aha-whsec-...`', '`message.reception` / `message.delivered` / `message.transient_error` / `message.bounced` / `message.failed` / `message.suppressed`'],
            ],
          },
          {
            type: 'p',
            text: '回调地址统一为 `{origin}/api/webhooks/ahasend/<endpointId>`。粘贴密钥时保留 `aha-rsec-` 或 `aha-whsec-` 完整前缀原文，不要 base64 解码（Standard Webhooks 验签按原文做 HMAC key）。如果入站和投递状态分用不同密钥的端点，请在后台建两个端点分别对应 Route URL 和普通 Webhook URL。',
          },
        ],
      },
      {
        id: 'troubleshooting',
        title: '常见问题',
        blocks: [
          {
            type: 'list',
            items: [
              '返回 401：最常见是把 Route 配了 `aha-whsec-` 密钥或把前缀删了，核对密钥原文。',
              '收不到入站：检查 MX、Route 是否启用且地址模式匹配 `*@域名`，以及 Route 的 Webhook URL 是否指向对应端点。',
              '发信报 403/404：检查 Account ID 是否正确，以及 API Key 是否有目标域名的发送权限。',
            ],
          },
        ],
      },
    ],
  },

  groundmail: {
    kind: 'groundmail',
    title: 'Groundmail 接入指南',
    summary:
      '发信字段兼容 Resend（`gm_...` Key），但域名接口、入站回查路径和 Stripe 风格验签都是 Groundmail 自有实现，请直接选 `Groundmail` 类型，不要用「兼容 Resend 协议」。',
    capabilities: ['支持发件', '支持收件', '支持域名 API'],
    sections: [
      {
        id: 'fields',
        title: '字段填写',
        blocks: [
          {
            type: 'table',
            headers: ['表单字段', '填写说明'],
            rows: [
              ['API Key', 'Groundmail 控制台 → API Keys 创建，形如 `gm_...`。需具备发件、收件读取（`GET /received-emails`）与域名读写权限'],
              ['API Base URL', '可选，默认 `https://api.groundmail.dev`'],
            ],
          },
        ],
      },
      {
        id: 'domain',
        title: '域名验证与开启入站',
        blocks: [
          {
            type: 'steps',
            items: [
              {
                title: '添加域名并发 DNS 记录',
                text: '后台调用 `POST /domains`，返回所有权 TXT（`_groundmail.<域名>`）、DKIM（`<selector>._domainkey`）和 return-path（`send.` 子域 CNAME）。发布后可点「验证」。',
              },
              {
                title: '理解验证标准',
                text: 'DKIM 和 return-path 都被确认后状态才为 `verified`，DMARC 只展示不阻断。刚发布 DNS 时 Groundmail 可能返回 400（邮件服务器尚未同步），隔几分钟再点验证即可。',
              },
              {
                title: '手动开启 Inbound（必做）',
                text: '适配器不会自动开入站：去 Groundmail 控制台 → 域名开启 `inbound`（或 API `PATCH /domains/{id}` 传 `{ "inbound_enabled": true }`）。',
              },
              {
                title: '发布入站 MX',
                text: '发布 `<你的域名> MX 10 mx.groundmail.dev`，回后台点「验证」让列表合并 `inbound_records`，确认 `inbound_status = active`。',
              },
            ],
          },
          {
            type: 'callout',
            tone: 'warning',
            text: '请务必使用独立子域（如 `mail.example.com`）开启入站 MX。若根域已有企业邮 MX，改成 `mx.groundmail.dev` 会把整域来信导走。',
          },
        ],
      },
      {
        id: 'webhook',
        title: 'Webhook 配置（Stripe 风格签名）',
        blocks: [
          {
            type: 'list',
            items: [
              '先在后台新建端点拿到 `{origin}/api/webhooks/groundmail/<endpointId>`。',
              '在 Groundmail 控制台 → Webhooks 新建，URL 填上面的地址；订阅 `email.received` 以及 `email.sent` / `email.delivered` / `email.delivery_delayed` / `email.bounced` / `email.complained` / `email.failed` / `email.suppressed`。',
              '签名密钥 `whsec_...` **只在创建时返回一次**，立刻原文粘贴回后台端点保存；之后无法再查看，忘了只能重建端点。',
              '验签头为 `Groundmail-Signature: t=<秒>,v1=<hex>`，HMAC-SHA256 密钥用 `whsec_...` 原文（适配器也兼容去掉前缀的候选），时间窗 ±5 分钟。',
            ],
          },
        ],
      },
      {
        id: 'troubleshooting',
        title: '常见问题',
        blocks: [
          {
            type: 'list',
            items: [
              '`email.opened` / `email.clicked` / `mailbox.*` 等未映射事件会被记为 `ignored`，不影响收发。',
              '收件正文拉取失败请检查 Key 是否有 `GET /received-emails` 权限。',
            ],
          },
        ],
      },
    ],
  },

  mailtrap: {
    kind: 'mailtrap',
    title: 'Mailtrap 接入指南',
    summary:
      '发信走 `send.api.mailtrap.io`，域名与收件管理走 `mailtrap.io/api`。域名 DNS 通过后还有一道合规审核（`compliant`），审核未过前本地显示 `pending` 是正常现象。',
    capabilities: ['支持发件', '支持收件', '支持域名 API', '批量 Webhook'],
    sections: [
      {
        id: 'fields',
        title: 'API Token 填写',
        blocks: [
          {
            type: 'table',
            headers: ['表单字段', '填写说明'],
            rows: [
              ['API Key', 'Mailtrap 控制台 → Settings → API Tokens 创建 Token，权限至少开 Email Sending、Inbound（读收件）以及域名读写'],
              ['Account ID', '不需要，留空即可'],
              ['API Base URL', '一般留空（默认 `https://mailtrap.io`）。注意它只作用于管理侧接口，发信地址固定是 `https://send.api.mailtrap.io/api/send`'],
            ],
          },
        ],
      },
      {
        id: 'domain',
        title: '发信域名与 Inbound 收件箱',
        blocks: [
          {
            type: 'steps',
            items: [
              {
                title: '添加发信域名',
                text: '后台调 `POST /api/domains` 返回 SPF（TXT）、两条 DKIM（CNAME）和 DMARC。`dns_verified=true` 且 `compliance_status=compliant` 才映射为 `verified`；`non_compliant` / `suspended` / `demo_exhausted` 为 `failed`，其余为 `pending`。',
              },
              {
                title: '等待合规审核',
                text: 'Mailtrap 没有单独的「立即验证」接口，后台「验证」按钮实际是重新拉取域名详情（会自动重跑 DNS 检查）。DNS 通过后通常还需几分钟合规审核，显示 `pending` 时等审核通过再发信。',
              },
              {
                title: '建 Inbound 收件箱（入站）',
                text: '在 Mailtrap 控制台 → Inbound 先建 folder 再建 inbox，选择 **custom domain** 并关联上一步的发送域名，inbox 地址显示为 `*@你的域名`（catch-all）。适配器不会自动建收件箱或开入站。',
              },
              {
                title: '发布入站 MX',
                text: '发布返回的 `inbound_mx` MX 记录（或在后台刷新域名后查看该记录）。若域名已有企业邮 MX，请改用独立子域。',
              },
            ],
          },
        ],
      },
      {
        id: 'webhook',
        title: 'Webhook 配置（支持两类共用一个端点）',
        blocks: [
          {
            type: 'list',
            items: [
              '回调地址：`{origin}/api/webhooks/mailtrap/<endpointId>`（入站与发信事件可以打同一个地址，后台会按类型分派）。',
              '入站：Mailtrap Webhooks 里类型选 **Inbound Inboxes**，选中刚建的收件箱。',
              '投递状态：再建一个类型 **Email Sending** 的 Webhook（或按界面配置指向同一 URL），订阅 `delivery` / `bounce` / `soft bounce` / `spam` / `suspension` / `reject`。',
              '签名密钥：Webhook 详情里的 signing secret（**32 位十六进制**），**原文**粘贴回后台端点（前缀不用处理，不要 base64 解码）。',
            ],
          },
          {
            type: 'p',
            text: '注意 Mailtrap 是**批量推送**：大约每 30 秒把事件打包成 `{ "events": [...] }`（最多 500 条）发一次。适配器会逐条去重处理；同批部分失败时后台返回 5xx 让 Mailtrap 重投，已处理的事件会被去重键挡住，因此收到信最长可能有约 30 秒额外延迟。',
          },
        ],
      },
      {
        id: 'troubleshooting',
        title: '常见问题',
        blocks: [
          {
            type: 'list',
            items: [
              '验签头为 `Mailtrap-Signature`，要求用原始请求体计算；代理或 CDN 改写 body 会导致 401。',
              '域名一直 `pending`：检查 Mailtrap 控制台域名详情里的 `compliance_status` 是否还是审核中或缺公司信息。',
            ],
          },
        ],
      },
    ],
  },

  plunk: {
    kind: 'plunk',
    title: 'Plunk 接入指南',
    summary:
      '使用 Secret Key（`sk_` 开头，不是 `pk_`）调接口。入站不是传统的 Webhook 列表，而是通过 **Workflows（工作流）** 的 Webhook 步骤把 `email.received` 转发到本站。',
    capabilities: ['支持发件', '支持收件', '支持域名 API', '支持自建实例'],
    sections: [
      {
        id: 'fields',
        title: '字段填写（Secret Key 与托管基地址）',
        blocks: [
          {
            type: 'table',
            headers: ['表单字段', '填写说明'],
            rows: [
              ['API Key', 'Plunk 控制台 → 项目 Settings → API Keys → 复制 **Secret Key**（`sk_` 开头）。`pk_` 公开 Key 只能调 `/v1/track`，发信会 401'],
              ['API Base URL', '托管版**留空即可**（默认 `https://next-api.useplunk.com`）。注意旧地址 `api.useplunk.com` 已下线返回 410，别手动填它。自建实例填实例地址，例如 `https://plunk.example.com`（不要带 `/api`）'],
              ['Account ID', '不用填（域名接口按 Key 定位项目）'],
            ],
          },
        ],
      },
      {
        id: 'domain',
        title: '域名与入站 MX',
        blocks: [
          {
            type: 'list',
            items: [
              '后台添加域名会自动拼出 **3 条 DKIM CNAME**（`{token}._domainkey`，指向 `{token}.dkim.amazonses.com`，发信必需缺一不可）以及 `plunk.<域名>` 子域的 MAIL FROM MX/TXT。',
              '**入站 MX（可选）**：`MX <你的域名> → inbound-smtp.<SES 区域>.amazonaws.com`（优先级 10）。Plunk 只对**发信已完全验证（`verified`）**的域名处理入站 MX。',
              '入站是 catch-all，且 Plunk 每 5 分钟自动查一次 DNS（后台点「验证」会立即触发一次检查）。同一个域名若在 Plunk 多个项目里验证过，每个项目都会推一份事件，本站按 `messageId` 去重。',
            ],
          },
          {
            type: 'callout',
            tone: 'warning',
            text: '若域名已有 Google Workspace / M365 等 MX，入站 MX 请配在独立子域（如 `mail.example.com`）上，别覆盖根域 MX。',
          },
        ],
      },
      {
        id: 'webhook',
        title: '用工作流（Workflows）配置回调（关键差异）',
        blocks: [
          {
            type: 'steps',
            items: [
              {
                title: '后台先建端点拿地址和密钥',
                text: '「收件 Webhook → 新建端点」选 Plunk。Plunk 原生载荷不带标准签名头，所以后台「签名密钥」填的是你自己定义的一串随机密码（作为共享密钥）。回调地址形如 `{origin}/api/webhooks/plunk/<endpointId>`。',
              },
              {
                title: 'Plunk 里新建 Workflow',
                text: 'Plunk 控制台 → **Workflows** → 新建，触发器（Trigger）选 `email.received`。',
              },
              {
                title: '添加 Webhook 步骤',
                text: '加一个 **Webhook** 步骤：URL 填端点地址；Method 选 `POST`；Headers 填 `{"X-Plunk-Secret": "<与后台端点完全一致的密钥>"}`；**Body 留空**用默认载荷（正文在 `event.body` 里，本站不主动回查，因为 Plunk 没有按 ID 拉取入站邮件的接口）。',
              },
              {
                title: '启用工作流',
                text: '**新建的 Workflow 默认是停用状态，一定要手动启用！** 需要投递状态回写的话，再为 `email.sent` / `email.delivery` / `email.bounce` / `email.complaint` 各建一个工作流，用同样的 Header 指向同一个端点 URL。',
              },
            ],
          },
        ],
      },
      {
        id: 'troubleshooting',
        title: '常见问题',
        blocks: [
          {
            type: 'list',
            items: [
              'Plunk 的 Activity 里能看到 Inbound，但本站收不到：99% 是 Workflow 没启用、触发器选错、或 Header 名/值写错（必须是 `X-Plunk-Secret`）。',
              '`email.open` / `email.click` / 联系人事件不用订阅，适配器会记成 `ignored`。',
            ],
          },
        ],
      },
    ],
  },

  reloop: {
    kind: 'reloop',
    title: 'Reloop 接入指南',
    summary:
      '认证头是 `x-api-key: rl_...`（不是 Bearer）。支持收发与域名 API；入站 Webhook 只带元数据，正文由本站拿 `email_id` 调接口回查。',
    capabilities: ['支持发件', '支持收件', '支持域名 API'],
    sections: [
      {
        id: 'fields',
        title: 'API Key 与域名 DNS',
        blocks: [
          {
            type: 'list',
            items: [
              'Reloop 控制台 → API Keys → 新建，复制 `rl_` 开头的 Key（只显示一次）填入 API Key。Account ID 不用填；API Base URL 一般留空（默认 `https://reloop.sh`）。',
              '后台添加域名时一次性传了 `sending_email: true` 和 `receiving_email: true`，接口返回的 `dnsRecords[]` 会全部写入域名记录。',
              '域名 `status = active` 才映射为 `verified`。点「验证」会调 `POST /api/domain/v1/verify/{id}`，但 Reloop 是**异步检查 DNS**（只返回 `verifying`），如果点完仍是 `pending`，过十几秒再点一次即可。',
              '发布记录时包含 `purpose=receiving` 的那条收件 MX（通常指向 `inbound.reloop.sh`）。根域已有企业邮 MX 时请换独立子域。',
            ],
          },
        ],
      },
      {
        id: 'webhook',
        title: 'Webhook 配置（账号级端点）',
        blocks: [
          {
            type: 'steps',
            items: [
              {
                title: '后台新建端点',
                text: '复制回调地址 `{origin}/api/webhooks/reloop/<endpointId>`。',
              },
              {
                title: 'Reloop 控制台添加 Webhook',
                text: 'Reloop 控制台 → Webhooks → 新建端点（账号级，不需要建工作流），URL 填上面的地址。至少勾 `email.received`；建议加勾 `email.sent` / `email.delivered` / `email.bounced` / `email.failed` / `email.complained` / `email.delivery_delayed`。',
              },
              {
                title: '回填签名密钥',
                text: '把端点详情里的签名密钥（`whsec_...`）原文粘贴回后台保存。验签格式 `Reloop-Signature: t=<秒>,v1=<hex>`，密钥按原文使用，不做 base64 解码。',
              },
            ],
          },
        ],
      },
      {
        id: 'troubleshooting',
        title: '常见问题',
        blocks: [
          {
            type: 'list',
            items: [
              'Reloop 面板 Inbox 里有信、本站收不到：先确认 Webhook 订阅了 `email.received`；另外 Reloop 按 `mailbox_id` 归档收件箱，确认控制台是否给任意收件地址自动建了 Inbox（事件里不带有效 `email_id` 或正文回查失败都会报错）。',
              '时间窗 ±5 分钟，服务器时钟偏差大返回 401；去重优先用 `Reloop-Id`（`whev_...`）。',
            ],
          },
        ],
      },
    ],
  },

  cloudflare: {
    kind: 'cloudflare',
    title: 'Cloudflare Email Routing 接入指南',
    summary:
      '**只支持收件，不支持发件**；不需要 API Key，也没有域名 API。原理是由部署在 Cloudflare Workers 上的一段脚本接收 Email Routing 转发的原始邮件并签名 POST 回本站。',
    capabilities: ['仅支持收件', '无需 API Key', '需部署 Cloudflare Worker'],
    sections: [
      {
        id: 'overview',
        title: '创建服务商（无需密钥）',
        blocks: [
          {
            type: 'steps',
            items: [
              {
                title: '添加 Cloudflare Email Routing 服务商',
                text: '类型选 `Cloudflare Email Routing`，填个名称直接保存。表单里没有 API Key / Account ID / API Base URL。',
              },
              {
                title: '打开「生成 Worker 代码」',
                text: '保存后会自动弹出 Worker 弹窗（以后可点服务商卡片上的「生成 Worker 代码」重开）。先在弹窗里选或新建一个收件 Webhook 端点。',
              },
            ],
          },
          {
            type: 'callout',
            tone: 'info',
            text: '生成代码前，请确保后台「站点信息」里已配置 **站点 URL**（或环境变量 `BETTER_AUTH_URL`），否则弹窗会提示无法生成回调地址。域名 DNS 需托管在 Cloudflare（NS 已指向 Cloudflare），因为 Email Routing 要求域名在 Cloudflare 账号下完成 onboarding。',
          },
        ],
      },
      {
        id: 'worker',
        title: '部署 Cloudflare Worker 与密钥',
        blocks: [
          {
            type: 'steps',
            items: [
              {
                title: '记录端点签名密钥',
                text: '新建端点时随机生成的密钥只在当前弹窗会话显示一次（服务端不回显明文）。**先复制保存它**；如果是选已有端点且忘了密钥，去「收件 Webhook」点「编辑」重设密钥。',
              },
              {
                title: '部署 Worker',
                text: 'Cloudflare 控制台 → Workers & Pages → 创建 Worker，把弹窗里生成的代码整段替换粘贴进去并 Deploy。',
              },
              {
                title: '配置 Worker Secret',
                text: '进入该 Worker → Settings → Variables and Secrets → 添加 Secret：名称固定为 `ASMS_WEBHOOK_SECRET`，值填上一步对应端点的签名密钥（至少 8 位）。也可用命令行 `wrangler secret put ASMS_WEBHOOK_SECRET`。',
              },
              {
                title: '绑定 Email Routing',
                text: '到 Cloudflare 控制台对应域名的 Email Routing 设置里，把 Catch-all（或指定地址）的接收动作设为 **Send to a Worker**，选择刚部署的这个 Worker。',
              },
            ],
          },
        ],
      },
      {
        id: 'domain',
        title: '在 asms2 添加域名并手动标记验证',
        blocks: [
          {
            type: 'list',
            items: [
              'Cloudflare Email Routing 没有域名管理 API，所以要在后台「域名管理」手动添加这个域名（绑定到该 Cloudflare 服务商）。',
              '确认 Cloudflare 侧 Email Routing 已启用且 MX 已生效（Cloudflare 会自动写入 Email Routing 所需的 MX 与 SPF TXT），然后在后台域名卡片点「标记已验证」。',
              '开启域名「接收邮件」开关后，向该域名下任一邮箱发信测试，Worker 会实时 POST 到 `/api/webhooks/cloudflare/<endpointId>`（使用 Standard Webhooks 签名）。',
              'Cloudflare 只收不发：域名的「发送邮件」开关会被隐藏。如需发信，请另配一家发信服务商作为默认发件。',
            ],
          },
        ],
      },
      {
        id: 'troubleshooting',
        title: '常见问题',
        blocks: [
          {
            type: 'list',
            items: [
              'Worker 返回 401：Cloudflare Worker 的 `ASMS_WEBHOOK_SECRET` 与后台端点密钥不一致，或改了端点密钥忘了更新 Worker Secret。',
              'Worker 报错超时 / 5xx：单封原始 MIME 过大会触发 Worker 体积限制（弹窗内代码顶部有上限常量），在 Cloudflare Worker 日志里查看具体报错。',
              '邮件根本没进 Worker：检查 Cloudflare Email Routing 的 Catch-all / 规则路由动作是否确实选了 `Send to a Worker` 并绑定了正确的 Worker。',
            ],
          },
        ],
      },
    ],
  },

  custom: {
    kind: 'custom',
    title: '兼容 Resend 协议（自定义网关）接入指南',
    summary:
      '复用 Resend 适配器，只是把 API 基地址换成你填写的网关地址。适用于真正完整实现了 Resend API 与 Svix 回调协议的自建网关或代理转发服务。',
    capabilities: ['支持发件', '支持收件', '支持域名 API', '必须填 API Base URL'],
    sections: [
      {
        id: 'fields',
        title: '字段填写与适用边界',
        blocks: [
          {
            type: 'table',
            headers: ['表单字段', '填写说明'],
            rows: [
              ['API Key', '自定义网关要求的 Bearer API Key（通常形如 `re_...`，以你的网关签发为准）'],
              ['API Base URL', '**必填**：兼容 Resend 协议的服务根地址，例如 `https://mail.example.com`（不要带 `/emails` 后缀，适配器会自己拼 `/emails`）'],
            ],
          },
          {
            type: 'callout',
            tone: 'warning',
            text: '只有「真兼容 Resend 协议」的服务才能选这一项。它要求网关支持：`POST /emails` 发信、`GET /emails/receiving/{id}` 拉取入站正文、域名管理 REST 接口，以及 **Svix 风格签名头**（`svix-id` / `svix-timestamp` / `svix-signature`）。Groundmail 这类只是字段长得像 Resend 的服务请选它自己的类型，填在这里会失败。',
          },
        ],
      },
      {
        id: 'webhook',
        title: '域名与 Webhook',
        blocks: [
          {
            type: 'list',
            items: [
              '域名与 DNS 流程与 Resend 一致：添加后自动发现/创建域名并返回记录，发布后点「验证」。',
              '端点回调地址：`{origin}/api/webhooks/custom/<endpointId>`（在服务商控制台配 Webhook 时把路径换成该地址）。',
              '签名密钥填网关返回的 `whsec_...`（Svix secret），原文粘贴回后台端点。事件订阅 `email.received` 与常用投递状态事件即可。',
            ],
          },
        ],
      },
    ],
  },
}

# 架构与设计

## 1. 定位与边界

asms2 是**邮件应用层**，不是邮件传输代理（MTA）。后面的设计基本都从这一点推出来：

- **发件**交给域名绑定的那家服务商，`from` 必须是它已经验证过的域名。支持 Resend / UnitPost / AhaSend / Groundmail / Mailtrap / Plunk / Reloop，也可以接自建的 Resend 协议网关，或接入部署在 VPS 上的独立 Go Agent（`vps`）。
- **收件**靠对方代收：域名 MX 指过去，服务商收到后发 Webhook，我们再去拉正文。有的服务商事件里直接带正文，有的只给 ID，得回查一次。Cloudflare Email Routing 仅支持收件，由管理后台生成的 Worker 代码主动把原始邮件推回本站。`vps` 由 VPS 上的 Go Agent 监听 25 端口收原始 MIME、HMAC 签名后直接放进 Webhook 请求体（随事件带正文，不需要回查）。
- 因此**主程序内没有 SMTP / IMAP / POP3 服务端**，也**没法在投递阶段退信**。地址不存在或别名邮箱已过期，只能写 `unrouted_message` 或者丢弃，对外仍然返回 200。`vps` 的 SMTP 监听器运行在 VPS 的独立 Go 二进制里（仓库 `agent/`），不在 asms2 进程内；它只对未接入本机的域名拒绝开放中继，对已接入域名同样 catch-all 接收后交 `ingestInbound` 路由，退信 DSN 仅回写发件状态而不用于拒收来信。

这条边界带来几个绕不过去的产品行为：别名邮箱过期不复活、收不下的信要有墓碑表、投递状态只能等 Webhook 回写。

### 1.1 非目标

| 不做                                      | 原因                                                    |
| ----------------------------------------- | ------------------------------------------------------- |
| SMTP / IMAP / POP3                        | 不自建 MTA；对外暴露邮件协议是另一个量级的工程          |
| 可视化富文本编辑器 / 日历 / 通讯录 / 网盘 | 写信是 Markdown 源码 + 实时预览，不做 Word 式所见即所得 |
| 邮箱共享与团队委派                        | v1 一人一邮箱，权限模型保持简单                         |
| 多站点 / 多租户                           | 单实例单站点，站点配置单行                              |
| 自建反垃圾引擎                            | 依赖服务商抑制列表与退信机制                            |

## 2. 模块划分

| 模块          | 职责                                              | 代码位置                                                                                                                                   |
| ------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 用户面板      | 邮箱管理、收发件、筛选、配额、个人设置、API 访问  | `src/routes/mail*`、`src/routes/settings*`、`src/components/mail/*`、`src/components/developer/*`                                          |
| 管理面板      | 站点、域名、服务商、Webhook、登录方式、用户、日志 | `src/routes/admin*`、`src/components/admin/*`                                                                                              |
| 邮件适配层    | 统一收发/域名/Webhook 验签，错误归一              | `src/server/providers/*`                                                                                                                   |
| 收件处理      | 验签 → 去重 → 解析收件人 → 拉正文 → 净化 → 入库   | `src/server/webhooks/process.ts`、`src/server/mail/ingest.ts`                                                                              |
| 发件服务      | 校验 → 配额 → 调服务商 → 落库                     | `src/server/mail/send.ts`                                                                                                                  |
| 认证与权限    | Better Auth、角色、API Key、守卫                  | `src/server/auth/*`                                                                                                                        |
| 等级与配额    | 能力解析、自动升级、升级码兑换                    | `src/server/levels*.ts`、`src/server/level-upgrade.ts`、`src/server/fns/admin/{levels,upgrade-codes}.ts`、`src/server/fns/upgrade-code.ts` |
| Telegram 通知 | Bot 配置、绑定码、update 分发、入站推送           | `src/server/telegram/*`、`src/routes/api/telegram/webhook.ts`                                                                              |
| 附加推送      | pushoo 多通道推送、token 加密与入站分发           | `src/server/push/*`、`src/server/fns/push.ts`                                                                                              |
| 数据层        | Drizzle schema、libSQL 客户端、迁移               | `src/db/*`、`drizzle/*`                                                                                                                    |
| 定时任务      | 过期邮箱、垃圾/墓碑清理                           | `src/server/jobs/sweep.ts`、`src/routes/api/cron/sweep.ts`                                                                                 |

依赖方向（强约束）：

```
routes / components → server/fns → server/{mail,webhooks,jobs,telegram,push} → providers / db
```

反向依赖禁止：service 不引用路由，adapter 不读数据库与环境变量。

### 2.1 入口

进得来的一共七种请求，鉴权各不相同，别串了：

| 入口          | 路径                                    | 鉴权                              | 用途                                                                    |
| ------------- | --------------------------------------- | --------------------------------- | ----------------------------------------------------------------------- |
| 面板 RPC      | `createServerFn`                        | session cookie                    | 面板全部读写                                                            |
| 对外 REST     | `/api/v1/*`                             | `x-api-key`                       | 脚本/第三方集成                                                         |
| 收件回调      | `/api/webhooks/{provider}/{endpointId}` | Svix / Standard Webhooks 验签     | 服务商或 Cloudflare Worker 推送                                         |
| Telegram 回调 | `/api/telegram/webhook`                 | `X-Telegram-Bot-Api-Secret-Token` | Bot 更新                                                                |
| 定时任务      | `/api/cron/sweep`                       | `CRON_SECRET`                     | 过期与清理                                                              |
| 健康检查      | `/api/health`                           | 无（公开只读）                    | 进程/DB 与 sweep 状态                                                   |
| 实时事件      | `/api/events`                           | session cookie                    | 收件/发件/邮箱变更通知（自托管默认开、Vercel 默认关，关闭时前端不请求） |

### 2.2 适配层契约

`MailProvider` 是服务商的唯一出口，业务层只认这个接口和 `ProviderError`：

| 方法                                         | 说明                                                               | 必需     |
| -------------------------------------------- | ------------------------------------------------------------------ | -------- |
| `capabilities`                               | `{ send, receive, domainApi, webhook }`，管理面板据此灰化功能      | ✅       |
| `requiresApiKey?`                            | 是否需要填写 API Key，默认 true；Cloudflare Email Routing 为 false | 可选     |
| `send(msg, cfg)`                             | 发件，返回 `{ providerMessageId }`                                 | 发件必需 |
| `getInbound(id, cfg)`                        | 拉取收件正文与头（Webhook 已带正文时不会被调用）                   | 收件必需 |
| `getAttachment?`                             | 附件下载（面板已接 UI：`/api/attachments/:id`）                    | 可选     |
| `createDomain? / getDomain? / verifyDomain?` | 域名托管                                                           | 可选     |
| `verifyWebhook(raw, headers, cfg)`           | 验签并把事件归一为 `inbound / status / ignored`（可返回 Promise）  | 收件必需 |

运行时配置 `{ apiKey, apiBaseUrl?, accountId?, webhookSecret? }` 由 service 解密后传进来，适配器自己不读库、不读 env，所以测试时直接塞一份配置就能跑。

七家完整服务商都在：`resend`、`unitpost`、`ahasend`、`groundmail`、`mailtrap`、`plunk`、`reloop`（`resend` 可通过 `apiBaseUrl` 接兼容 Resend 协议的网关）；`cloudflare`（Cloudflare Email Routing）现阶段只收件，MIME 在服务端用 `postal-mime` 解析；`vps` 对接 VPS 独立 Go Agent，发件交 Agent 直连 MX，收件由 Agent 直接推原始 MIME，域名 API 与 DNS 验证也调 Agent（`publicHostname` 存在 `provider_config.externalAccountId`）。业务层只认 `kind` 和归一后的事件，不会冒出任何服务商私有字段名——这条是硬约束，破了就等于把适配层作废。

## 3. 数据模型

### 3.1 实体关系

```mermaid
erDiagram
  user ||--o{ mailbox : "拥有"
  user ||--o{ apikey : "签发"
  user ||--o{ daily_usage : "累计"
  user ||--o{ audit_log : "产生"
  user ||--o{ user_activity : "产生"
  user }o--|| user_level : "属于"
  user ||--o{ level_upgrade_redemption : "兑换"
  user_level ||--o{ level_upgrade_code : "目标"
  level_upgrade_code ||--o{ level_upgrade_redemption : "记录"
  provider_config ||--o{ domain : "承载"
  provider_config ||--o{ webhook_endpoint : "签名"
  domain ||--o{ mailbox : "提供地址"
  mailbox ||--o{ message : "收录"
  message ||--|| message_body : "正文"
  message ||--o{ attachment : "附件"

  user {
    text id PK
    text email UK
    text role "user|admin"
    int mailbox_limit "覆盖值，可空"
    int send_limit "覆盖值，可空"
    text level_id "等级，可空=跟随默认"
    int level_since "进入当前等级的时间"
  }
  user_level {
    text id PK
    text name UK
    int sort_order "越大越高"
    bool is_default
    text auto_upgrade_level_id "自动升级目标"
    int auto_upgrade_after_days
  }
  level_upgrade_code {
    text id PK
    text code UK
    text level_id FK
    int max_uses "null=不限"
    int used_count
    int starts_at
    int ends_at
  }
  mailbox {
    text id PK
    text address UK
    text kind "permanent|temp|agent"
    int expires_at "别名邮箱考察期"
    int retained_at "已永久保留"
  }
  message {
    text id PK
    text mailbox_id FK
    text direction "inbound|outbound"
    text folder "inbox|sent|trash|spam"
    int received_at
  }
  provider_config {
    text id PK
    text kind "resend|unitpost|ahasend|groundmail|mailtrap|plunk|reloop|cloudflare|vps"
    text api_key_enc
  }
  domain {
    text id PK
    text hostname UK
    bool allow_permanent_create
    bool allow_temp_create
    bool allow_agent_create
  }
```

时间统一为 Unix **秒**（Drizzle `mode: 'timestamp'`），ID 为 nanoid 文本。

### 3.2 表清单

**认证（Better Auth 生成，6 张）**

| 表             | 关键字段                                                                                               | 说明                                                                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `user`         | id, email(UK), name, role, banned, `mailbox_limit`, `send_limit`, `level_id`, `level_since`, createdAt | 前两列为单用户配额覆盖，NULL 表示跟随等级；`level_id` NULL 表示跟随默认等级，`level_since` 为自动升级计时起点（NULL 沿用 `created_at`） |
| `session`      | id, token(UK), userId, expiresAt, ipAddress, userAgent                                                 | 会话                                                                                                                                    |
| `account`      | id, userId, providerId, accountId, password, accessToken…                                              | 密码与 OAuth，开启 token 加密                                                                                                           |
| `verification` | id, identifier, value, expiresAt                                                                       | 邮箱验证/重置                                                                                                                           |
| `passkey`      | id, userId, credentialID, publicKey, counter, deviceType, backedUp, aaguid                             | `@better-auth/passkey` 插件                                                                                                             |
| `apikey`       | id, name, start, key(哈希), referenceId, rateLimit*, metadata                                          | `@better-auth/api-key` 插件；`metadata.mailboxId` 绑定单邮箱，`metadata.scope='agent'` 为 Agent 专用 Key                                |

**站点（3 张）**

| 表              | 关键字段                                                                                                                                                                                                                                                                                                                                                                                                             | 说明                                                |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `site_settings` | 单行 `default`；站点资料、注册开关、`email_verification_required`、`email_domain_whitelist_enabled` / `_json`（注册域名白名单）、`temp_ttl_minutes`（考察期）、`temp_grace_minutes`、冷却时长、`deleted_mailbox_retention_days`、`allow_temp_send`、`announcement_markdown`（全站 Markdown 公告，空串关闭）、时区（默认配额与前缀长度等列已废弃，改用 `user_level`；`admin_can_read_mail` 已废弃，均为避免删列保留） | typed 单行配置，零散扩展放 `extra_json`             |
| `auth_provider` | kind（email/google/github/oidc/passkey）、providerId(UK，运行时 ID 与回调路径段)、displayName、enabled、clientId、clientSecretEnc、issuer、scopes                                                                                                                                                                                                                                                                    | 登录方式配置，保存后触发 auth 实例重建；OIDC 可多条 |
| `app_meta`      | key(PK), value                                                                                                                                                                                                                                                                                                                                                                                                       | 配置版本号等（含 `user_levels_version`）            |

全站公告（`site_settings.announcement_markdown`）：

- 管理员在「管理后台 → 站点信息 → 全站公告」编辑 Markdown 源码（上限 10,000 字符，支持标题、列表、引用、代码、表格、链接等），表单内可预览，点击本页「保存」后生效；留空即隐藏。
- 写入复用 `adminUpdateSettingsFn`（`requireAdmin()` + zod 长度校验、审计与配置版本 bump），读取由 `getPublicSiteConfig()` 下发 `announcementMarkdown`（属公开站点配置字段，不写入邮件或用户私有数据）。保存后管理端会使 `publicSite` 缓存与根路由失效。
- 在根布局 `RootDocument` 全局挂载 `SiteAnnouncement`（`src/components/application/ui/site-announcement.tsx`），因此全站所有页面（含未登录公开页）都以固定定位显示在**右下角**（`right-3 bottom-3 sm:right-6 sm:bottom-6`，`max-w-sm`）；邮箱未选邮件空态不再嵌入公告。
- 卡片使用 BoardUI `Announcement`（`bunx boardui@latest add announcement` 安装至 `src/components/base/announcement/announcement.tsx`），传 `icon={RiMegaphoneLine}`、**不传 `title`**（界面不显示「站点公告」字样，仅保留无障碍 `aria-label`）、`p-6` 内边距（关闭按钮同步 `closeClassName="top-6 end-6"` 对齐）与本地化关闭文案。本地源码扩展：`title` 改为可选并在缺省时省略 `<p>`；`description` 外层由 `<p>` 改为 `<div>` 避免块级 Markdown 非法嵌套；新增 `onDismiss`（点击关闭立即触发，先于退出动画）与 `closeClassName`。外层容器 `pointer-events-none`，卡片自身 `pointer-events-auto`，`z-50` 低于模态框（`z-100`）与 Toast（`z-130`）。
- **24 小时关闭记忆**：记录存浏览器 `localStorage` 键 `asms2:site-announcement-dismissal`，值为 `{ fingerprint, until }`（`fingerprint` 为去首尾空白后 Markdown 的双种子 FNV-1a + 长度指纹，`until` 为关闭时刻起 24 小时的毫秒时间戳）。点击关闭立即在 `onDismiss` 中持久化（避免退出动画未完成时刷新丢失记录），同一公告在 `until` 前不渲染；到期定时器在当前页也会自动重现卡片。公告正文变更（指纹不同）、修改关闭记录或记录到期后重新显示；跨标签页通过 `storage` 事件同步隐藏/重现。`localStorage` 不可用或内容损坏时降级为正常显示，不阻塞页面。客户端挂载并读取完本地记录前不输出卡片，避免已关闭公告在刷新时闪一下。
- 空串或纯空白不渲染卡片；Markdown 正文区限制 `max-h-80` 独立滚动（可键盘聚焦滚动并带 `ScrollFade` 顶部渐隐），图标与关闭按钮始终可见。
- 展示与预览共用 `MarkdownContent`（`src/components/application/ui/markdown-content.tsx`）：基于 `@tanstack/markdown/react` 直接输出 React 节点，`allowHtml={false}`、`headingIds={false}`，不使用 `dangerouslySetInnerHTML`；链接协议由解析器过滤，http(s) 外链以新窗口打开并带 `rel="noopener noreferrer"`，不使用邮件正文的 sandbox iframe 路径。

**等级与升级（3 张）**

| 表                         | 关键字段                                                                                                                                                                                                                                                                                                                                          | 说明                                                                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `user_level`               | id, name(UK), 配额三项、`permanent_prefix_min` / `temp_prefix_min`、`allow_send` / `allow_send_attachments` / `allow_attachments`、`permanent_domain_ids_json` / `temp_domain_ids_json` / `agent_domain_ids_json`（另有 `agent_create_per_hour`）, `is_default`, `sort_order`, `upgrade_hint`, `auto_upgrade_level_id`, `auto_upgrade_after_days` | 配额与能力的唯一载体；能力解析优先级：个人覆盖 > 等级 > 代码内默认值。`prefix_max` / `new_account_send_cooldown_hours` 已废弃保留 |
| `level_upgrade_code`       | id, code(UK), levelId, note, `max_uses`, `used_count`, `starts_at`, `ends_at`, `enabled`                                                                                                                                                                                                                                                          | 升级码；`max_uses` NULL = 不限，时间窗两侧都可留空，码明文存储                                                                    |
| `level_upgrade_redemption` | id, codeId, userId, fromLevelId, toLevelId，UK(codeId,userId)                                                                                                                                                                                                                                                                                     | 每人每码一次的判定依据 + 升级来源台账                                                                                             |

细节（能力解析、自动升级、升级码兑换）见 [levels.md](./levels.md)。

**邮箱与邮件（4 张）**

| 表             | 关键字段                                                                                                                                                | 说明                                                                                                                                                                                                                                  |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mailbox`      | id, userId, domainId, localPart, address(UK), displayName, kind, status, expiresAt, **retainedAt**, lastReceivedAt, deletedAt                           | `kind`：`permanent` / `temp` / `agent`。别名邮箱考察期结束前收件 → `retainedAt` 有值、`expiresAt=NULL`；`agent` 长期有效（`expiresAt` 恒 NULL）；`displayName` 主邮箱与 Agent 邮箱为发件名（空则用用户昵称），别名邮箱为 addy.io 备注 |
| `message`      | id, userId(冗余), mailboxId, direction, folder, providerMessageId, from/to/cc, subject, snippet, status, isRead, isStarred, attachmentCount, receivedAt | 列表只查此表，不拖正文                                                                                                                                                                                                                |
| `message_body` | messageId(PK/FK), htmlRaw, htmlSanitized, textBody, headersJson                                                                                         | 1:1，净化结果入库                                                                                                                                                                                                                     |
| `attachment`   | id, messageId, providerAttachmentId, filename, contentType, size                                                                                        | 只存元数据，内容按需向服务商取                                                                                                                                                                                                        |

**服务商与域名（3 张）**

| 表                 | 关键字段                                                                                                                                                                                        | 说明                                                                                                    |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `provider_config`  | id, kind, label, apiKeyEnc, apiKeyLast4, apiBaseUrl, externalAccountId, isDefaultForSend, status                                                                                                | 同类型可多份，密钥 AES-256-GCM 加密；AhaSend 需 account_id；`isDefaultForSend` 决定系统邮件走哪个服务商 |
| `domain`           | id, hostname(UK), providerConfigId, providerDomainId, **allowPermanentCreate**, **allowTempCreate**, **allowAgentCreate**, status, receivingEnabled, sendingEnabled, isDefault*, dnsRecordsJson | 一域一商；三个 `allow*Create` 只管新建（分别对应主邮箱 / 别名邮箱 / Agent 邮箱）；`purpose` 已废弃      |
| `webhook_endpoint` | id(URL 中的 publicId), providerConfigId, label, signingSecretEnc, enabled, eventCount                                                                                                           | 一商可多端点                                                                                            |

**运营（6 张）**

| 表                 | 关键字段                                                                                                           | 说明                              |
| ------------------ | ------------------------------------------------------------------------------------------------------------------ | --------------------------------- |
| `daily_usage`      | userId, usageDate, sentCount, receivedCount，UK(userId,usageDate)                                                  | 日发件配额计数                    |
| `webhook_event`    | endpointId, providerEventId, type, status, payloadJson, outcome, attempts，UK(endpointId,eventId)                  | 幂等去重 + 死信 + 处理结果留痕    |
| `unrouted_message` | providerMessageId, from, to, subject, reason(`unknown/expired/domain_disabled/mailbox_disabled/provider_mismatch`) | 无法投递的墓碑，默认保留 7 天     |
| `audit_log`        | actorUserId, action, targetType, targetId, metaJson, ip, ua                                                        | 管理操作审计                      |
| `user_activity`    | userId, action, detailJson, ip, ua                                                                                 | 用户操作流水，180 天保留          |
| `spam_decision`    | userId, fromAddress, subject, model, probability, outcome(`ham/spam/trash/archive/reject/error`), error, createdAt | 反垃圾决策模型处理记录，30 天保留 |

### 3.3 关键索引与约束

- `mailbox(address)` UNIQUE；`(domain_id, local_part)` 普通索引（0016 起不再是 UNIQUE：软删墓碑会占住唯一索引）；`(user_id, kind, status)`；`(kind, status, expires_at)` 供清理扫描。
- `message(mailbox_id, folder, received_at)`、`(user_id, folder, received_at)`：单邮箱 / 全部邮箱列表。
- `message(provider_config_id, provider_message_id)` UNIQUE：收发幂等。
- `message(thread_key)`、`(internet_message_id)`：为后续线程聚合预留。
- `daily_usage(user_id, usage_date)` UNIQUE：配额 UPSERT 的冲突目标。
- `user_activity(user_id, created_at)`：用户详情按用户分页倒序读；`created_at` 给保留期清理扫描。
- `mailbox(user_id, kind, created_at, id)`（0038 起）：别名限流与邮箱列表 keyset 分页共用，游标为 base64url 编码的 `createdAt秒:id`。
- `spam_decision(user_id, created_at, id)`（0038 起）：个人设置按用户倒序 keyset 分页（base64url 游标，前端用游标栈支持前进/后退，兼容旧 `offset`）；`(created_at)` 给 30 天保留期清理扫描。
- `webhook_event(endpoint_id, provider_event_id)` UNIQUE：抢占去重分三种结果：新插入或上次 `failed` / 卡死超 `STALE_RECEIVED_MS`（5 分钟）的 `received` 条件更新成功 → 本次获得处理权（`attempts` 递增）；`processed` / `ignored` / 重试耗尽 → 终态重复返回 `{ duplicate: true }`（HTTP 200）；**未过期的 `received`（另一个请求正在处理）或并发 UPDATE 抢占失败 → 返回 HTTP 503 并带 `Retry-After: 15`**，促使服务商/Go spool 保留副本稍后重投（绝不能返回 200 让发送方删掉队列副本，否则原请求随后失败就会丢信）。
- `user_level(name)` UNIQUE；`user_level(auto_upgrade_level_id)`：删除等级前清理指向它的自动升级配置。
- `level_upgrade_code(code)` UNIQUE：兑换按码 O(1) 定位；`level_upgrade_redemption(code_id, user_id)` UNIQUE：同一用户对同一升级码只能兑换一次。

### 3.4 存储兼容

- 同一套 schema 支持 `file:./data/asms2.db` 与 `libsql://…turso.io`，驱动为 `@libsql/client`。
- 只使用两端都支持的 SQL：普通索引、UPSERT、`batch`；不用触发器、`ATTACH`、长事务。
- 多表写入用 `db.batch([...])`；远程 `libsql://` 会展开成 HTTPS（Hrana over HTTP），每次独立 `db.select/update` 都是一次独立 HTTP 往返，而 `db.batch` 把多条语句合并到一次 pipeline 请求里。互不依赖的只读查询（如邮件主行与附件元数据、会话总数与列表、条件 UPDATE 与未读数统计）也可放进同一个 `db.batch` 取回；`Promise.all` 多个查询只是并发多个 HTTP 请求，不减少请求与子请求数。
- `leftJoin` 下的嵌套对象（如 `body: { ... }`）避免混用常量 SQL 列：Drizzle 的 `nullifyMap` 在组内首个 `Column` 为 NULL 时会把整组置 null（纯文本邮件 `html_sanitized` 为空时会连带丢 `textBody`），因此详情查询使用扁平字段；`headers_json` 仅在 `includeHeaders` 时选择，默认用 `null` 占位。
- 迁移与备份流程见 [database.md](./database.md)。
- `PRAGMA optimize`：本地 `file:` 库由 sweep 每分钟照常执行；远程 Turso 按 `app_meta` 的 `sweep:last_remote_optimize_at` 节流为每 24 小时最多一次（通过 `db.run` 执行，避免每次 sweep 额外打一次 HTTPS 往返）。

## 4. 权限模型

### 4.1 角色

| 角色   | 来源                | 说明                           |
| ------ | ------------------- | ------------------------------ |
| 访客   | 无 session          | 仅登录/注册页与公开站点信息    |
| 用户   | `user.role='user'`  | 只能操作自己的资源             |
| 管理员 | `user.role='admin'` | 配置与治理；默认不可读邮件正文 |

首个管理员：`BOOTSTRAP_ADMIN_EMAIL` 对应账号在**站内无管理员且邮箱已验证**时自动提权（注册/验证后触发）。

### 4.2 权限矩阵

| 资源 / 动作                        | 访客 | 用户                                                                                                        | 管理员                     |
| ---------------------------------- | ---- | ----------------------------------------------------------------------------------------------------------- | -------------------------- |
| 站点公开信息                       | 读   | 读                                                                                                          | 读写                       |
| 域名 / 服务商 / Webhook / 登录方式 | —    | —                                                                                                           | 读写                       |
| 创建主邮箱                         | —    | 受等级配额                                                                                                  | 受配额                     |
| 创建别名邮箱                       | —    | 不限量，受频率限制                                                                                          | 同用户                     |
| 创建 Agent 邮箱                    | —    | 仅 API；受等级每小时上限                                                                                    | 同用户（经 API）           |
| 删除/停用自己的邮箱                | —    | ✅                                                                                                          | ✅                         |
| 查看邮件                           | —    | 仅自己                                                                                                      | 元数据全站；正文默认不可见 |
| 发件                               | —    | 主邮箱默认可发；别名受 `allowTempSend`；**Agent 仅 API 通道**（`channel='api'`），均受 `allowSend` 与日限额 | 同用户（不代发）           |
| 升级码兑换                         | —    | ✅（只升不降）                                                                                              | 同用户                     |
| 等级 / 升级码管理                  | —    | —                                                                                                           | 读写                       |
| API Key                            | —    | 自己签发/吊销                                                                                               | 同用户                     |
| 用户管理（封禁/配额/等级）         | —    | —                                                                                                           | ✅                         |
| 审计日志                           | —    | 仅自己的关键操作                                                                                            | 全站                       |

### 4.3 三道闸

1. **路由**：`/mail`、`/settings`（`/settings/*` 由父路由统一守卫）、`/admin` 在 `beforeLoad` 校验 session；`/admin` 再校验 `role`，非管理员抛 404（不暴露存在性）。`/apis` 只保留 307 重定向到 `/settings/api`。
2. **server function**：每个函数首行 `requireUser()` / `requireVerifiedUser()` / `requireAdmin()`；写操作只走 POST。`requireAdmin` 与 `requireVerifiedUser` 同一口径：站点开启邮箱验证后，未验证的管理员同样 403。
3. **查询层**：所有查询显式带 `userId`；跨资源操作先 `getMailboxOrThrow(userId, id)`。

### 4.4 隐私与审计

- 管理员不能读取邮件正文；`admin_can_read_mail` 列仅为避免破坏性迁移保留，已废弃且不再出现在后台。
- 服务商 Key、OAuth Secret、Webhook Secret 只存密文，接口只回末四位或 `hasSecret`。
- 封禁用户立即停止收发并使会话失效；已有邮件按普通保留策略处理，不单独承诺 30 天。

## 5. 关键流程

### 5.1 收件

```
服务商代收（域名 MX 指向它）
  → POST /api/webhooks/{kind}/{endpointId}
  → 查端点 → 取密钥 → 按 kind 验签（±5 分钟）
  → 插入 webhook_event（endpointId + eventId 唯一）→ 冲突时：终态 processed/ignored 返回 200 duplicate；处理中或并发抢占中抛 503（Retry-After: 15）触发稍后重投；failed 或超时 received 条件重抢
  → 按归一事件分发：inbound 入库；status 更新出站状态；ignored 记日志
  → 200（处理失败或事件仍在处理中返回 5xx/503 触发重试）
```

入库细节：

1. 取 `to[]` 归一化，按 `address` 查 `mailbox`（唯一索引）；保留前缀映射到同域名 `admin@`。
2. 从命中的候选里选**第一个可投递**的邮箱（域名已验证且开启收件、归属当前服务商、邮箱 `active`、用户未封禁且满足邮箱验证、别名未过期）投递；前面已过期（grace 期内未墓碑化）或停用的候选不会挡住后面的有效收件人。所有候选都不可投递时，按第一个候选的原因写 `unrouted_message`（单收件人原因码与旧口径一致：`expired` / `mailbox_disabled` / `domain_disabled` / `account_disabled` / `provider_mismatch` 等）；完全未命中写 `unknown`。
3. 调服务商的 `getInbound()` 拉正文，超时 15s；AhaSend 的 `message.routing` 已在事件里带正文，跳过这一步。失败抛 5xx 让服务商重试。
4. `sanitize-html` 白名单净化，生成 snippet 与纯文本。
5. 收件规则（`decideInboundForUser`）与用户级反垃圾（`decideSpamForUser`）并行执行（反垃圾超时/失败放行）；命中后按配置移入垃圾箱 / 回收站 / 归档，或拒收并写 `unrouted_message(reason='spam')`（未路由写入直接用 `ON CONFLICT DO NOTHING` 单次落库）。反垃圾 `spam_decision`（30 天保留）作为待写语句收集，不阻塞主邮件事务。
6. `db.batch` 写 `message` + `message_body` + `attachment` + 更新 `mailbox`（别名邮箱同时置 `retainedAt`、清空 `expiresAt`）+ 收件计数。
7. 主邮件落库后：附件并发上传（上限 4 路）并用一次 `db.batch` 回写 `storageKey`，`spam_decision` 记录用一次独立 `db.batch` 批量写（日志写失败只记日志、不回滚已入库邮件；`reject` 分支提前批量写日志）。Telegram / pushoo 通知直接消费 ingest 传入的快照上下文（含归属、文件夹、snippet 与正文前 2000 字符），不再各自回查 `message` 和 `message_body`；push 通道的 `lastNotifiedAt/lastError` 也用一次 `db.batch` 回写。
8. 主邮件批次发生唯一键冲突视为重复投递，返回 200。

### 5.2 发件

```
鉴权 → 校验邮箱归属/主邮箱/域名已验证且允许发信
  → 预留配额（原子 UPSERT）
  → 选服务商（域名绑定）
  → adapter.send（idempotencyKey = send/{mailboxId}/{uuid}）
  → 成功落库；不可重试失败回滚配额
  → 投递、退信、投诉等事件归一为 status 回写状态
```

- 附件：base64 传给服务商，单封 ≤10MB、≤3 个。
- 发件人名称：取邮箱 `displayName`（主邮箱可在 `/settings/mailbox` 配置，建邮箱时与 `POST /api/v1/mailboxes` 的 `displayName` 也可设置）；未配置或为空白时回退到用户昵称 `user.name`。
- 别名邮箱默认不可发信（`allow_temp_send`）；Agent 邮箱仅能通过 API 发信（`sendMail` 校验 `channel === 'api'`，仅 `/api/v1/send` 传入；面板与 Telegram 回复 403，网页端不列为可发件人、禁用回复），API 发信不受 `allow_temp_send` 限制，只受 `allow_send` 与每日发件配额约束。
- 专用 Agent API Key（`metadata.scope='agent'`）：所有接受 `authenticateApiKey` 的 `/api/v1/*` 与附件下载路由都会通过 `assertApiKeyMailboxScope` / `assertApiKeyCanCreateMailbox` 把访问限制在 `kind='agent'` 邮箱内；普通全权限 Key 行为不变。接入 Prompt 由 `src/lib/agent-prompt.ts` 的 `buildAgentPrompt()` 生成，在 `/settings/api` 的「AI Agent 邮箱接入」卡片一键复制。
- Agent 邮箱前端与落地页入口：「创建邮箱」弹窗（`create-mailbox-modal.tsx`）用三分段 `主邮箱 / 别名邮箱 / Agent 邮箱`，Agent 标签只展示介绍卡片与跳转按钮（跳 `/settings/api#agent`），不触发面板创建；`/settings/mailbox` 仅在有 Agent 邮箱时显示第三分组，可改发件名、导出和删除（发件仅限 API，写信人下拉框与回复/转发均排除 Agent）；「AI Agent 邮箱接入」面板组件在 `src/components/developer/agent-access-panel.tsx`；落地页 Hero 为三行标题并在 `heroDesc`/`heroCaption` 提及 Agent 邮箱，正文另设 `<Section id="agent">` 配专属图版 `src/components/marketing/exhibits/agent.tsx`（`AgentExhibit`）。
- 失败可重试（5xx/429）时保留配额，由用户重试；4xx 明确失败则回滚。

### 5.3 别名邮箱生命周期

只有一条规则：**创建后 1 小时是考察期，期内收到任意一封邮件就永久保留**——`retainedAt` 落时间、`expiresAt` 置空。一封都没等到，到期就失效，而且不会复活。

| 时刻            | 事件     | expiresAt | retainedAt | 状态                 |
| --------------- | -------- | --------- | ---------- | -------------------- |
| T0              | 创建     | T0+60m    | NULL       | active               |
| T0+18m          | 收到首封 | NULL      | T0+18m     | active（已保留）     |
| T0+60m          | 始终无信 | 不变      | NULL       | expired              |
| 到期+grace      | 清理任务 | —         | —          | 邮件清空，邮箱留墓碑 |
| 墓碑化+cooldown | 地址释放 | —         | —          | 可被重新注册         |

- 读取时惰性判定 + 每分钟 cron 落库，双保险；已保留的 `expiresAt` 为 NULL，不会被清理。
- 墓碑 `deletedAt` 记录**实际软删（墓碑化）时刻**（不回推 graceCutoff），冷却期 `temp_cooldown_hours` 从墓碑化时刻起算；即使 grace 配置得不小于冷却时长，也不会跳过冷却。
- 到期后不复活，迟到邮件进墓碑。
- 创建限流：每小时上限取等级 `temp_create_per_hour`（无等级时默认 20）；按小时桶原子预占，删除别名邮箱不归还。随机前缀的最短长度取该等级的 `temp_prefix_min`。

### 5.4 配额

- 额度一律走等级解析（个人覆盖 > 等级 > 代码内默认值），执行侧用 `resolveUserCapabilitiesById(userId)` 按 id 读库，不信任调用方传的会话字段。
- 主邮箱：`user.mailbox_limit` → `level.permanent_mailbox_limit` → 默认 5。停用的邮箱仍占额度。
- 日发件：`user.send_limit` → `level.daily_send_limit` → 默认 5，按站点时区切日。
- 别名邮箱每小时：`level.temp_create_per_hour` → 默认 20。
- Agent 邮箱每小时：`level.agent_create_per_hour` → 默认 10，小时桶计数、删除不归还；域名开关 `allow_agent_create` + 等级白名单 `agent_domain_ids_json`。
- 前缀长度：最长固定 32 位（`PREFIX_MAX_LENGTH`）；最短 `level.permanent_prefix_min` / `temp_prefix_min` 由管理员自由设置（默认 3 / 8）。例外：Agent 邮箱固定 `agent-` + 1–26 位 `[a-z0-9]`（总长 ≤32），仅 API 创建。
- 发件权限：`level.allow_send`（默认允许）；为 false 时 `sendMail` 直接 403。
- 附件权限：`allow_attachments` 控制接收，`allow_send_attachments` 控制发送，均只看等级。
- 站点配额、前缀长度与发信冷却的同名字段已废弃，不再参与解析；`prefix_max` 与 `new_account_send_cooldown_hours` 列仅为避免删列保留。
- 域名白名单与附件权限只看等级，没有个人覆盖；白名单数据损坏按「拒绝全部域名」处理（fail closed）。
- 预留用单条 `INSERT … ON CONFLICT … DO UPDATE … WHERE sent_count < limit`，受影响行数为 0 即超额。
- 失败回滚 `refundSendQuota`；超时等未知结果不回滚（宁可少发不可超发）。

等级变更的失效窗口、自动升级与升级码见 [levels.md](./levels.md)。

### 5.5 列表与筛选

- 路由：`/mail?mailbox=&folder=&q=`，`folder` 限定 `inbox|sent|spam|trash|archive`。
- 默认全部邮箱聚合；指定 `mailbox` 时走 `(mailbox_id, folder, received_at)` 索引。
- 游标为 `receivedAt_id`（按首个 `_` 切分，兼容 id 含下划线），一次取 `limit+1` 条判断 `hasMore`；邮箱列表/单箱视图的未读数用走 `message_unread_idx` 覆盖索引的标量子查询随邮箱行一次返回（省一次远程往返）。
- API `/api/v1/messages` 支持 `view=flat`（Agent Key 默认，`listMessagesFlat`）：普通 `innerJoin(mailbox)` 按 `(received_at DESC, id DESC)` 范围扫描，不用窗口函数折叠线程、不额外查 `threadCount` 聚合，单页远程读取为一次 SQL 往返；`view=thread` 保留会话折叠。
- `/api/v1/mailboxes` 与反垃圾决策记录（`listSpamDecisions`）支持 keyset `cursor`（base64url 编码的 `${时间}:${id}`，走带 `id` 尾列的复合索引 `(user_id, ..., created_at, id)`），深翻页不再随 `OFFSET` 增大线性变慢；面板反垃圾记录用游标栈实现上一页/下一页。
- 搜索：主题 + 发件人 `LIKE`（短词也能搜），≥3 字符时并入 FTS5 trigram（`ftsMatchIds`），范围限定当前用户。

### 5.6 域名接入

1. 选服务商 → 填主机名（建议 `mail.example.com`）→ 勾选允许新建的邮箱类型。
2. 调 `createDomain` 获取 DNS 记录并落库。
3. 管理员到 DNS 服务商添加记录（MX 优先级 10、SPF、DKIM）。
4. 点「验证」→ `verifyDomain` 后轮询 `getDomain` 状态。
5. 开启接收/发送、设置默认域。

根域要是已经有 MX（Google Workspace、企业邮之类），必须改用子域。不然加记录的那一刻，整个域的来信都会被导去服务商。

### 5.7 登录方式（动态）

登录方式都塞在 `auth_provider` 一张表里：`kind` 决定类型（`email` 邮箱密码，默认开、`google`、`github`、`oidc`、`passkey`），`providerId` 是运行时唯一 ID。
内置类型（email/google/github/passkey）的 `providerId` 固定等于 `kind`；`oidc` 允许添加多条，每条用管理员自定义的 `providerId`（小写字母/数字/中划线）作为回调路径段。
Better Auth 的 `emailAndPassword` / `socialProviders` / 插件列表在实例创建时固定，因此 `getAuth()` 是带版本号的异步单例：

- 管理面板保存 → `app_meta.auth_config_version` 自增 → 进程内 `invalidateAuthCache()`。
- 下次请求发现版本变化即重建实例；多实例靠 30s 版本轮询生效。
- 回调地址为 `{BETTER_AUTH_URL}/api/auth/callback/{providerId}`；OIDC 的 `providerId` 即自定义回调标识。
- 至少保留一种启用的方式：停用/删除最后一种由服务端拒绝（409）。
- 删除方式只删配置行，`account` 里的密码/社交凭证保留；重新添加后仍可登录。
- Passkey 的 `rpID` / `origin` 取自 `BETTER_AUTH_URL`，因此生产必须使用 HTTPS。

账号绑定（`account.accountLinking`）：

- 已启用的 OAuth 方式全部进 `trustedProviders`：管理员配置的 IdP 即本站可信来源，绑定不再依赖 IdP 返回 `email_verified`。
- `allowDifferentEmails: true`：允许绑定邮箱不同的账号（个人 GitHub 常见）；前提是已登录并完成目标平台授权。
- `/settings/security`「第三方账号」列出已绑定的 `account` 行与仍可绑定的方式，解绑走 `unlinkSsoAccountFn`（带 `userId` 兜底 + 审计日志）。
- 解绑后登录方式不能归零：服务端按 `account` 行 + Passkey 计数，剩最后一种时拒绝。
- 管理员用户页按 `account` 行展示「登录来源」，OIDC 取 `auth_provider.display_name`，Passkey 单独计数。

邮箱验证（`site_settings.email_verification_required`）：

- 只影响邮箱密码注册的新用户；开启时会把存量用户回填为已验证，避免全员被锁。
- 验证邮件复用站点服务商 + 已验证且开启发信的域名（发件人 `noreply@{hostname}`），不占用户配额。
- 未验证用户仍可登录，但 `/mail`、`/settings/*`、`/admin` 会重定向到 `/verify-email`。

注册域名白名单（`site_settings.email_domain_whitelist_enabled` / `_json`）：

- 管理面板「登录设置 → 邮箱密码」维护，开启后只有列表内域名的邮箱能通过邮箱密码注册；已有账号登录、OAuth 注册不受影响。
- 注册页在白名单开启时改为「前缀输入 + 后缀下拉」：用户只填 @ 之前的部分，后缀只能从列表里选，请求里的域名必然是白名单内的那一个（`AuthCard.emailField` 覆盖默认邮箱输入）。关闭白名单时恢复自由输入完整邮箱。
- 判定点是 Better Auth 的全局 `hooks.before`，按路径命中 `/sign-up/email`，在写库前抛 403。页面上的预校验只是体验优化，直接调接口同样会被拒。
- 匹配为精确域名：`example.com` 不放行 `mail.example.com`。归一（小写、去 `@` 前缀、去首尾点）在读写两侧都做，`src/lib/email-domain.ts` 是唯一口径。
- 开启但列表为空 = 拒绝所有注册（fail closed）；面板保存时直接拒绝这种组合，让「开启」只可能带有可用域名。

别名地址去重（`src/lib/email-identity.ts` / `src/server/auth/email-identity.ts`）：

- 地址里的 `.` 与 `+` 后缀不参与账号区分：`username@`、`user.name@`、`user.name+tag@`、`username+tag@` 视为同一个邮箱，第二个注册会被拒（422，文案点明规则）。
- 判定点在 `databaseHooks.user.create.before`，因此邮箱密码注册与第三方登录首次建号走同一口径；`hooks.before` 只命中 `/sign-up/email`，覆盖不到 OAuth 建号。
- 库里仍保存用户输入的原始地址（登录、收发按原样走），归一值只用于冲突判定；域名精确比较（域名里的点是真实的）。
- 不加「归一邮箱列 + 唯一索引」：存量回填要在迁移 SQL 里再实现一遍规则，历史别名账号还会让唯一索引直接建不上。
- 已知边界：登录与找回密码仍按原地址精确匹配，用别名地址登录会失败，需用注册时那个地址。

### 5.8 账号注销

用户自助注销在 `/settings/security` 的「注销账号」里，流程是三步确认（风险清单 → 输入账号邮箱 → 输入当前登录密码）；服务端 `deleteAccountFn` 还会独立校验一遍：`confirmations` 必须是字面量 3、邮箱二次比对、`verifyCurrentPassword()` 走 Better Auth 的 `verifyPassword`（无密码账号跳过）、最后一个未封禁管理员拒绝注销（与 `adminUpdateUserFn` 同口径）。成功后写审计 `account.self_delete`，`actorUserId` 留空（user 行已删），身份与清理计数进 `metaJson`。

数据清理在 `src/server/account/purge.ts`：

- **不依赖 ON DELETE CASCADE**：libSQL 连接池只有首个连接执行过 `PRAGMA foreign_keys=ON`，远程 Turso 也不保证；靠级联会出现「user 行没了、正文与附件还在」。
- 顺序固定：邮件（复用 `server/mail/purge.ts`，一并处理正文、附件行、对象存储、FTS）→ 引用 user/mailbox 的从表 → `mailbox` → `user`。反序就拿不到 `storage_key`，附件二进制会永久滞留在 bucket。
- 邮件超过 200 批（每批 500 封）直接抛 409，不删 user 行：宁可让用户重试一次，也不留孤儿数据。
- 地址不做墓碑化，注销后立即释放、可被重新注册——墓碑的意义是「原主人冷却期内找回」，此时已无主体可找回。UI 上写明这一点。

清理逻辑与 sweep 共用同一份实现（`purgeMessages` / `deleteInChunks`），避免两套删除代码各写一遍。

## 6. 前端

### 6.1 路由

| 路由                                                        | 页面                                                        |
| ----------------------------------------------------------- | ----------------------------------------------------------- |
| `/login`、`/register`                                       | 认证（按站点配置渲染登录方式）                              |
| `/verify-email`                                             | 邮箱验证提醒与重发                                          |
| `/mail`、`/mail/$messageId`                                 | 三栏邮件界面，阅读区可深链                                  |
| `/settings/profile`                                         | 昵称、Telegram 绑定                                         |
| `/settings/mailbox`                                         | 邮箱管理：主邮箱发件名、复制 / 查看 / 导出 / 删除邮箱       |
| `/settings/level`                                           | 当前等级、配额占用、升级码兑换                              |
| `/settings/security`                                        | 邮箱验证、Passkey、修改密码、登录设备、第三方账号、注销账号 |
| `/settings/api`                                             | API Key 管理、接口文档、Bitwarden addy.io 集成              |
| `/admin`、`/admin/{site,domains,providers,auth,users,logs}` | 管理后台                                                    |
| `/admin/levels`、`/admin/upgrade-codes`                     | 用户等级、自动升级配置、升级码管理                          |

### 6.2 布局

- 侧栏 272px（手机端抽屉）→ 列表 380–420px → 阅读区自适应；≤768px 列表与阅读二选一。
- 侧栏「搜索邮箱」打开命令面板式弹层（`src/components/mail/mailbox-palette.tsx`）：输入即过滤邮箱，按主邮箱 / 别名邮箱分组，底部固定快捷键提示、「管理邮箱」与分页加载入口；选中后写入 `mailboxId` 并保持当前文件夹不变。弹层的搜索框、图标颜色与行内边距对齐全局命令面板；`⌘/Ctrl+Shift+K` 可随时唤起（由 `MailShell` 处理，桌面侧栏与移动抽屉共用）。
- 侧栏桌面端粘住视口（`sticky top-0 h-dvh`，占满一屏），页面滚动时底部的外观偏好不随文档滚走；导航列表在侧栏内部独立滚动。
- `/settings` 与 `/admin` 共用 `NavShell`（`src/components/shell/nav-shell.tsx`）：同一套账户卡 + 侧栏导航，设置页内容限宽 4xl；`/mail`、`/settings`、`/admin` 侧栏底部统一复用 `SidebarPreferences`（主题切换 + 语言切换）。
- 写信是右下角悬浮窗口（Gmail 风格）：可同时开多封，同一时间只展开一封，其余最小化为标题条；支持最小化、全屏、保存并关闭，手机端自动铺满可用视口。新建邮箱仍用 Modal；管理表格用卡片行 + Switch。

### 6.3 组件

| 界面         | 复用的 BoardUI 组件                                                                          |
| ------------ | -------------------------------------------------------------------------------------------- |
| 登录 / 注册  | `AuthCard` + `SocialButton` + `LoginMethodButtons` + `Input` + `Button`                      |
| 应用外壳     | `Button` / `IconButton` / `Avatar` / `Counter` / `Dropdown` / `Drawer` / `ThemeToggle`       |
| 新建邮箱     | `Modal` + `SegmentedControl` + `Input` + `Select`                                            |
| 写信         | `Select` + `Dropdown` + `Input` + `Textarea` + `TagGroup` + `Button`                         |
| 邮件列表     | 组合行（`Counter` `Skeleton` `Spinner`），非表格                                             |
| 邮箱切换弹层 | `CommandPalette` + `CommandPaletteSection` + `CommandPaletteItem`（快捷键由 MailShell 处理） |
| 阅读器       | `IconButton` + `Chip` + `Divider` + sandbox `iframe`                                         |
| 管理后台     | `PageSection`（组合）+ `Switch` + `Select` + `Input` + `Chip` + `Modal`                      |

- 一律优先使用 `src/components/` 下的 BoardUI 组件；缺件先 `npx boardui@latest add <name>`，不手写替代品。
- 没有现成件的「邮箱列表 / 邮件行 / 阅读器」由 BoardUI 原语组合，只用语义 token 与复合排版类。
- 正文渲染在 `sandbox` iframe 中（`sandbox="allow-popups allow-popups-to-escape-sandbox"`，不开 `allow-scripts`），默认禁止远程图片（可手动加载）。
- **`mailto:` 链接本站内接管**：`/mail` 下普通 DOM 的 `mailto:` 左键点击由 `MailShell` 拦截并直接调 `openCompose`（`⌘/Ctrl` 等修饰键或中键点击仍走系统邮件客户端）；邮件 HTML 沙箱内无法跑脚本，改由 `src/lib/mailto.ts` 的 `rewriteMailtoLinksInHtml` 在 `buildSrcDoc` 时把 `<a href="mailto:...">` 重写到同源静态桥接页 `/mailto-bridge.html`（脚本外置在 `/mailto-bridge.js` 以符合 CSP `script-src 'self'`）。桥接页在弹出的新标签页里用 `BroadcastChannel`（`asms2-mailto`，降级 `localStorage` 事件 + id 去重）把解析好的 `to/cc/bcc/subject/text` 发回已挂载的 `MailShell` 并尝试 `window.close()`；若浏览器拒绝自动关页，页面保留「前往邮箱 / 关闭此页」入口。公开页（`/terms`、`/privacy`）的联系邮箱不拦截。
- 写信正文默认 Markdown（`src/lib/markdown.ts`）：解析一次同时产出邮件 HTML 与纯文本，预览与发送共用同一份结果；单换行按硬换行、裸链接自动成链、原始 HTML 转义。纯文本模式回落到原来的 `textToHtml`。
- 写信窗口（`src/components/mail/compose-window.tsx`）的收件人是 `TagGroup` chips，输入逗号/分号/回车即确认；抄送、密送按需展开。格式工具栏收在底栏的字体按钮里，纯文本模式与预览在「更多选项」/眼睛按钮切换。`⌘/Ctrl+Enter` 发送。
- 本机草稿按写信窗口 id 分别保存在 `localStorage`（`compose/draft-store.ts`），同一个用户可同时存在多份草稿；回复/转发窗口同样会保存，附件内容不落本机。旧版单草稿键会在首次读取时迁移。关闭 / 最小化会立即 flush 当前草稿。

### 6.4 数据获取

- Query key 统一定义在 `src/lib/query-keys.ts`，组件里不写裸字面量，失效时才不会漏。
- 列表 20s 轮询只刷新首页、邮箱列表 60s；已读/星标走 `useMutation` 乐观补丁，不做整表失效，由下一轮轮询收敛。
- server function 返回 `{ ok, data | error }`，统一 `unwrap()` 抛错给 UI。
- 快捷键：`c` 写信、`/` 聚焦搜索、`⌘/Ctrl+Shift+K` 搜索邮箱；写信为悬浮窗口（同一窗口内 `⌘/Ctrl+Enter` 发送），阅读为可深链路由。

## 7. 安全要点

- **XSS**：三道都得在——入库前 `sanitize-html` 白名单净化、渲染放进 sandbox iframe、再叠一层 CSP。少一道就等着账号被端。净化除了标签/属性白名单，还要给 `style` 加属性白名单（`position` / `z-index` / `transform` / 背景图一律丢），否则能在 iframe 里做全屏遮罩做视觉钓鱼。
- **原文不落库**：`message_body` 只存净化后的 HTML；`unrouted_message` / `webhook_event` 的 `payload_json` 是落库前经 `diagnostic-payload.ts` 脱敏的排查快照（正文只留长度、附件只留元数据）。`webhook_event.payload_json` 与 `outcome`（业务处理结果：入库 messageId / 未投递原因 / 去重 / 出站状态回写 / 忽略原因）会在管理后台「系统日志 → Webhook」列表与详情抽屉中展示；`unrouted_message.payload_json` 仍只写不读。
- **管理面**：Better Auth 的 `admin()` 插件权限面清零 —— `/api/auth/admin/*` 全部端点对任何角色 403，管理操作只走 `src/server/fns/admin/*`（带 `requireAdmin` + 审计 + 「不能降级/封禁自己」「至少保留一个未封禁管理员」）。`getFreshSession()` 额外拒绝 `impersonatedBy` 非空的会话。
- **密钥**：AES-256-GCM，IV 和 tag 跟密文一起存。`SECRET_ENCRYPTION_KEY` 丢了，库里所有服务商 Key、OAuth Secret 都得重录，没有后门。
- **CSRF**：Better Auth 自带；自己写的写接口要额外校验来源。
- **枚举**：建邮箱必须登录，也不对外提供「这个地址存不存在」的查询。
- **滥用**：日发件限额、别名邮箱与 Agent 邮箱各自的小时创建限流、可全站停发，投诉率超阈值就停用域名。交给外部 AI Agent 时建议用专用 Agent Key（`scope='agent'`），即使 Key 泄漏或 Agent 跑偏也无法读取/发信于用户主邮箱。Webhook 入口在验签前就要读 body，因此先按 IP 限流（进程内固定窗口，默认 600/分钟，`WEBHOOK_RATE_LIMIT` 可调）再读流。
- **SSRF**：净化阶段不抓任何远程资源；邮件里的图片是浏览器直连，服务端不代取。会被服务端请求的地址（服务商 `apiBaseUrl`、OIDC `issuer`、对象存储 `endpoint`，以及用户级反垃圾 `baseUrl`）统一走 `normalizeApiBaseUrl`：强制 https、拒绝本机与内网；私网判定覆盖 IPv4 私网/回环/CGNAT/链路本地与完整 IPv6 解析（`fe80::/10`、`fc00::/7`、`fec0::/10`、组播 `ff00::/8`、`::/96` 含 IPv4-compatible、IPv4-mapped `::ffff:0:0/96`，以及嵌入私网 IPv4 的 NAT64 `64:ff9b::/96` 与 6to4 `2002::/16`）。反垃圾模型请求额外禁止跟随重定向（`redirect: 'error'`）且不回显上游响应体。
- **审计**：管理写操作、密钥变更全部落 `audit_log`；管理员不能读邮件正文。

## 8. 技术选型与关键决策

### 8.1 选型

| 层   | 选型             | 理由                                                                                            |
| ---- | ---------------- | ----------------------------------------------------------------------------------------------- |
| 框架 | TanStack Start   | 同仓库 server function + SSR，类型贯通；Nitro 可部署到 Node/VPS                                 |
| UI   | BoardUI          | 源码级组件、语义 token、暗色自动；避免自研基础件                                                |
| 数据 | Drizzle + libSQL | 一套 schema 同时跑本地 SQLite 与 Turso，迁移可审                                                |
| 认证 | Better Auth      | 内置 email/password、OAuth、admin、apiKey 插件，Drizzle adapter 官方支持                        |
| 邮件 | 多服务商适配层   | 七家 API 收发 + Cloudflare 收件 + VPS Go Agent 自建收发；业务层不绑死任何一家，换服务商只换配置 |

### 8.2 关键取舍

| 决策                       | 原因                                   | 代价                                                 |
| -------------------------- | -------------------------------------- | ---------------------------------------------------- |
| 不自建 MTA，收信交给服务商 | 省掉 SMTP 服务、队列、反垃圾这一整套   | 退不了信；正文常常要二次拉取                         |
| 地址作为唯一路由键         | 收件 O(1) 定位；地址全局唯一，好审计   | 一封多收件人只投第一个可投递邮箱，其余记在 `to_json` |
| 别名邮箱「首封即永久」     | 先试用，有用就留下，比按天续命简单     | 需要 `retainedAt` 区分状态                           |
| 域名级新建开关而非全局     | 可把主域与别名域隔离，降低信誉风险     | 管理面板多两个开关                                   |
| 配额原子 UPSERT            | 并发下不超发                           | 失败回滚依赖错误分类                                 |
| 配额与能力挂在等级上       | 改额度只改一处；域名与附件也能按人群分 | 存量用户统一挂默认等级，站点自定义配额不再对其生效   |
| 升级码只升不降             | 兑换不该成为降级通道                   | 需要「强制指定等级」的场景要另做                     |
| 不删列、只加列             | 避免 SQLite 重建表伤及外键             | 会留下 `purpose` 这类废弃列                          |

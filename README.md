# asms2

**A Simple Mail Server v2** —— 自托管的邮件应用。收发走服务商 API，带多用户和别名邮箱管理，另外提供一套 REST API。

它不做 MTA。发信交给服务商；收信由对方代收，再用 Webhook 回推，要正文时再回查一次。所以这里没有 SMTP / IMAP，也没法在投递阶段退信——地址不存在就是收不下，只能落墓碑或者丢掉。

## 能做什么

- **主邮箱**：数量、前缀长度范围都由用户等级限制（默认等级 5 个、3–32 位），能收能发。发件名可在「邮箱管理」里按主邮箱配置，不配就用账号昵称。删掉的地址冷却 30 天才放出来。
- **别名邮箱**：能建多少个按等级给每小时限额，前缀长度同样看等级（默认 8–32 位），默认只收不发。开出来 1 小时内收到任意一封邮件就永久留下；一封都没等到就作废，不续期也不复活。
- **Agent 邮箱（AI Agent 专用）**：第三种独立类型 `kind='agent'`，固定 `agent-` 前缀 + 1–26 位小写字母数字（总长 ≤32），形如 `agent-x7k9p2q1m4@域名`。长期有效、无别名考察期、不占主邮箱名额。**只能经 API 创建，也只能经 API 发件**（`POST /api/v1/send`；网页面板和 Telegram 都不能发 Agent 邮箱）。网页端可正常看信、导出、改发件名和手动删除；「创建邮箱」弹窗里作为与主邮箱、别名邮箱平行的第三个标签展示介绍并一键跳转 API 页。给 AI Agent 用时，在「个人设置 → API 访问」的「AI Agent 邮箱接入」卡片一键创建**专用 Agent Key**（`metadata.scope='agent'`）并复制填好站点地址和密钥的完整 Prompt：该 Key 只能操作 Agent 邮箱，碰不到主邮箱和别名邮箱。按等级 `agent_create_per_hour` 做每小时创建限流（删除不归还当小时次数），受等级 `agent_domain_ids_json` 白名单与域名 `allow_agent_create` 开关约束。详见 [docs/api.md](./docs/api.md)。
- **收发界面**：三栏，默认把所有邮箱的邮件混在一起显示。左侧「搜索邮箱」是命令面板式弹层，列出全部邮箱（底部能进管理页，`⌘/Ctrl+Shift+K` 可直接唤起），选中后按邮箱筛选，也能按文件夹、关键词筛。写信、回复、转发、星标、回收站都有。写信窗口悬浮在右下角，可同时开多封、最小化、全屏；每封草稿自动存在本机，收件人以芯片展示，正文支持 Markdown、格式工具栏和实时预览。`⌘K` 命令面板可直接跳邮箱、文件夹和设置。搜索覆盖主题、发件人和正文全文。
- **换服务商不用换界面**：一个域名绑一家服务商，换掉后地址、邮件、历史都不动。每个域名单独控制能不能新建主邮箱、别名邮箱或 Agent 邮箱，发信也能单独关掉。
- **管理后台**：管站点配置、域名与 DNS、服务商 Key、Webhook、登录方式、用户和日志。
- **用户等级**：主邮箱数、每日发件、别名邮箱每小时创建数、Agent 邮箱每小时创建数、前缀最短长度、是否允许发件、收发附件权限、三类邮箱各自的可用域名白名单都挂在等级上，批量配置。等级还能设「在本等级停留 N 天后自动升级」，也能发升级码让用户自己兑换（可限使用次数与有效期）。
- **登录**：邮箱密码（邮箱验证可开可关）、Google / GitHub / OIDC、Passkey、对外 API Key 都支持；找回密码走系统邮件通道。
- **防滥用**：注册、登录、找回密码前，浏览器先做一次工作量证明（自托管，不依赖第三方）；按 IP 限流，计数存库；发件权限由用户等级控制；页面下发 nonce 版 CSP。
- **Telegram**：新邮件推到私聊，识别到验证码会单独拎出来；`/new` 能直接在对话里开别名地址。只处理私聊，群组消息一律拒绝。
- **对外 API**：`/api/v1/mailboxes`（GET 列表 / POST 创建 / DELETE 软删）、`/api/v1/domains`（可用域名查询）、`/api/v1/send`（发信与状态查询）、`/api/v1/messages`（列表/详情 GET、标记已读 PATCH），还有 addy.io 兼容的 `/api/v1/aliases`（Bitwarden 生成器可直接建别名邮箱）；`/api/attachments/:id` 附件下载也支持 API Key。支持专用 Agent Key（`metadata.scope='agent'`）隔离作用域，并在「个人设置 → API 访问」一键复制给 AI Agent 的完整 Prompt。Key 鉴权，带限流。面板支持单封 EML 和邮箱 MBOX 导出。
- **定时任务**：清理过期邮箱、回收站、墓碑、Webhook 事件和 Telegram 去重记录，另外跑等级自动升级。

## 服务商

| `kind`       | 服务商                   | 发件 | 收件 | 域名 API | Webhook | 文档                                            |
| ------------ | ------------------------ | ---- | ---- | -------- | ------- | ----------------------------------------------- |
| `resend`     | Resend                   | ✅   | ✅   | ✅       | ✅      | [resend.md](./docs/providers/resend.md)         |
| `unitpost`   | UnitPost                 | ✅   | ✅   | ✅       | ✅      | [unitpost.md](./docs/providers/unitpost.md)     |
| `ahasend`    | AhaSend                  | ✅   | ✅   | ✅       | ✅      | [ahasend.md](./docs/providers/ahasend.md)       |
| `groundmail` | Groundmail               | ✅   | ✅   | ✅       | ✅      | [groundmail.md](./docs/providers/groundmail.md) |
| `mailtrap`   | Mailtrap                 | ✅   | ✅   | ✅       | ✅      | [mailtrap.md](./docs/providers/mailtrap.md)     |
| `plunk`      | Plunk                    | ✅   | ✅   | ✅       | ✅      | [plunk.md](./docs/providers/plunk.md)           |
| `reloop`     | Reloop                   | ✅   | ✅   | ✅       | ✅      | [reloop.md](./docs/providers/reloop.md)         |
| `cloudflare` | Cloudflare Email Routing | —    | ✅   | —        | ✅      | [cloudflare.md](./docs/providers/cloudflare.md) |
| `vps`        | VPS 自建（Go Agent）     | ✅   | ✅   | ✅       | ✅      | [vps.md](./docs/providers/vps.md)               |

表中前七家都是完整实现，不是只做了发信。`resend` 的 `API Base URL` 也可以指向自建或第三方的 Resend 协议网关：对得上 `POST /emails`、Svix 验签、`/emails/receiving/{id}` 就能接，回调地址使用 `/api/webhooks/resend/<endpointId>`。`cloudflare`（Cloudflare Email Routing）现阶段只支持收件——管理后台生成 Worker 代码，管理员自行部署到 Cloudflare Workers 并配置 Email Routing，把来信推回本站 Webhook。`vps` 用于接入部署在 VPS 上的独立 Go Agent（`agent/` 目录单独编译打包）：Go 负责直连 MX 发件（带 DKIM/队列/退信状态回执）和监听 25 端口收信（自动域名与 DKIM/DNS 验证），再通过签名 Webhook 与主程序通信；主程序本身仍只走 HTTP，不内置 SMTP 服务端。

适配层就 `src/server/providers/types.ts` 一个接口。Webhook 进来先归一成 `inbound / status / ignored`，业务层不会碰到 `email_id`、`message.routing` 这类服务商私有字段。接新服务商就是加一个文件、注册一次。

## 跑起来

开发和构建用 Bun，生产跑 Node ≥ 22.12（`@tanstack/react-start` 的 engines 要求）。

```bash
bun install
cp .env.example .env.local   # 三个必须项要换掉
bun run db:migrate
bun run dev                  # http://localhost:3000
```

必须换的三个是 `BETTER_AUTH_SECRET`、`SECRET_ENCRYPTION_KEY`、`CRON_SECRET`，生成命令写在 [`.env.example`](./.env.example) 里。`DATABASE_URL` 默认指向本地 SQLite，也可以填 Turso 地址（这时还要给 `DATABASE_AUTH_TOKEN`）。

注册时用 `BOOTSTRAP_ADMIN_EMAIL` 那个账号，注册完会收到一封验证邮件（即使站点未开启「必须验证邮箱」）。站内还没有管理员时，点击邮件里的链接完成验证才会自动提权（只认这个邮箱，未验证不提权）。部署后尽快用它注册，提权完成后可以把变量清空。之后去 `/admin/providers` 填服务商 Key，去 `/admin/domains` 接域名。

顺手把 `admin@<域名>` 也注册掉：`postmaster`、`abuse`、`noreply` 这些保留前缀的来信会统一转投到它；不建的话这些信按 unrouted 处理。

只想看界面，跑 `bunx tsx scripts/seed-demo.ts` 会塞一套假服务商和演示域名进去。生产别跑。

提交前过三道：`bunx tsc --noEmit`、`bun run lint`、`bun run build`（CI 还会跑 `bun run check` 与 `bun run test`）。

## 上线

```bash
bun run db:migrate          # 首次，以及每次带迁移的发布
bun run build
node .output/server/index.mjs   # Nitro node-server，默认 3000
```

Nginx、cron、备份回滚等都写在 [docs/deployment.md](./docs/deployment.md)。

## 技术栈

TanStack Start（Vite + Nitro，`node-server`）· TanStack Router / Query · React 19 + BoardUI（Tailwind v4）· i18next（简体中文 / 繁體中文 / English）· Drizzle + libSQL（本地 SQLite / Turso）· Better Auth（密码、OAuth、OIDC、Passkey、API Key）。服务商适配层里只有 Resend 用官方 SDK，其余都是手写 HTTP 客户端。

## 文档

| 文档                                           | 内容                                                                                                                   |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| [docs/architecture.md](./docs/architecture.md) | 定位、模块、数据模型、权限、关键流程、前端与安全                                                                       |
| [docs/levels.md](./docs/levels.md)             | 用户等级与配额能力、自动升级、升级码                                                                                   |
| [docs/deployment.md](./docs/deployment.md)     | 环境变量、Nginx、cron、备份、排障、上线清单                                                                            |
| [docs/providers/](./docs/providers/)           | 服务商接入：Resend / UnitPost / AhaSend / Groundmail / Mailtrap / Plunk / Reloop / Cloudflare Email Routing / VPS 自建 |
| [docs/telegram.md](./docs/telegram.md)         | Telegram 机器人配置、命令、安全与排障                                                                                  |
| [docs/api.md](./docs/api.md)                   | 对外 REST API、错误码、限流                                                                                            |
| [docs/database.md](./docs/database.md)         | 迁移流程、SQLite / Turso、字段约定                                                                                     |
| [docs/development.md](./docs/development.md)   | 目录、别名、命令、改动流程、质量门                                                                                     |
| [docs/status.md](./docs/status.md)             | 已完成、已验证链路、未实现、已知风险                                                                                   |
| [AGENTS.md](./AGENTS.md)                       | 项目硬性约定与 BoardUI 规则                                                                                            |

## 还差什么

有些是故意没做的，不是排期问题：

- 没有 SMTP / IMAP。发往不存在或已失效地址的邮件，只能落 `unrouted_message` 或者丢掉，接口照样返回 200。
- 附件默认只存元数据（文件名、大小）；管理员配好 S3 兼容存储后可在面板里下载，下载时才转存到对象存储。
- 会话线程和全文检索已经做了：搜索 ≥3 字符时并入 FTS5 trigram，短词还是走主题/发件人 `LIKE`。
- 管理员不能读取邮件正文；不提供代发，也不做邮箱共享。
- 实时性靠 SSE（`/api/events`）。正常连接时列表 60 秒、邮箱 120 秒兜底轮询；SSE 关闭或断线时恢复约 20 秒（±15% 抖动）/60 秒。事件总线是进程内的，多实例部署仍以轮询兜底；Vercel 默认关闭 SSE，前端不会请求 `/api/events`。
- 界面支持简体中文、繁體中文与 English，登录页、侧栏和设置页都能切换；选择写入 cookie，SSR 按 cookie 或 `Accept-Language` 渲染，系统邮件与 Telegram 文案跟随对应语言。
- 改邮箱地址的验证流程还没写（找回密码已经有了）。

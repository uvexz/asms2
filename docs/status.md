# 实现状态

最后更新：2026-12-28

## 1. 已完成

实现顺序是 P0 地基 → P1 认证/站点 → P2 域名/收件 → P3 发件 → P4 管理面板 → P5 API/打磨。验收只看模块能不能用、链路能不能跑通，代码写完不算。

| 模块     | 状态 | 说明                                                                                                                                                                                                                                                           |
| -------- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 基础工程 | ✅   | BoardUI 组件与样式、`#/` 别名、libSQL 驱动                                                                                                                                                                                                                     |
| 国际化   | ✅   | 简体中文 / 繁體中文 / English；cookie + Accept-Language，SSR 按语言渲染，系统邮件与 Telegram 文案跟随语言                                                                                                                                                      |
| 认证     | ✅   | 邮箱密码（可开关邮箱验证、注册域名白名单）、动态 Google/GitHub/OIDC、Passkey、第三方账号绑定、admin 角色、对外 API Key                                                                                                                                         |
| 站点配置 | ✅   | 站点资料、注册开关、考察期、保留策略、时区（配额与前缀长度在等级中配置）                                                                                                                                                                                       |
| 邮箱     | ✅   | 主/别名/Agent 三类邮箱、配额、域名级新建开关（含 `allow_agent_create`）、软删与冷却；Agent 邮箱固定 `agent-` 前缀、长期有效                                                                                                                                    |
| 等级     | ✅   | 等级配额（含 Agent 每小时创建上限 `agent_create_per_hour`）、前缀最短长度、发件与收发附件开关、三类域名白名单（含 `agent_domain_ids_json`）、升级路径提示、自动升级、升级码兑换                                                                                |
| 收件     | ✅   | Webhook 验签、事件去重、正文拉取、HTML 净化、别名邮箱永久保留                                                                                                                                                                                                  |
| 发件     | ✅   | 原子配额、幂等发送、失败回滚、投递状态回写、附件元数据；发件通道区分（Agent 邮箱仅 `channel='api'` 可发）                                                                                                                                                      |
| 服务商   | ✅   | Resend / UnitPost / AhaSend / Groundmail / Mailtrap / Plunk / Reloop 实现发件、收件、域名 API 与 Webhook 归一；Cloudflare Email Routing 仅收件（生成 Worker 代码，管理员自行部署）                                                                             |
| 管理面板 | ✅   | 概览、站点、域名、服务商、Webhook、登录方式、用户、邮箱、附件存储、日志                                                                                                                                                                                        |
| 对外 API | ✅   | `/api/v1/{send,messages,mailboxes,domains}`（含 `PATCH /messages` 标记已读、`DELETE /mailboxes` 软删、`after` 增量参数、`inReplyTo` 透传）、附件下载 API Key 鉴权、专用 Agent Key（`metadata.scope='agent'`）作用域隔离、`/settings/api` 一键复制 Agent Prompt |     |
| Telegram | ✅   | 初始化配置、绑定码、入站推送（验证码提取）、别名邮箱自助、会话级通知开关                                                                                                                                                                                       |
| 定时任务 | ✅   | 过期邮箱、回收站、墓碑、Webhook 事件、Telegram 去重记录清理、等级自动升级                                                                                                                                                                                      |

## 2. 已验证的链路

下面这些都在本地真跑过，不是写完代码就算数：

- 注册 → `BOOTSTRAP_ADMIN_EMAIL` 对应账号在无管理员时自动提权。
- 创建主/别名邮箱 → 列表正确；别名邮箱初始 `expiresAt = createdAt + 3600s`。
- 模拟收件 → 入库、`<script>` 被净化、别名邮箱 `retainedAt` 有值且 `expiresAt` 清空。
- 失效的别名邮箱再收到信 → 进 `unrouted_message(expired)`，不复活。
- 用假 Key 调真实 Resend → 接口 502、错误信息透出、**配额回滚为 0**。
- API Key → `GET /api/v1/mailboxes` 200。
- Agent 邮箱（本地自动化测试验证，非外部邮箱真实收发联调）：
  - 默认创建生成 `agent-` + 10 位小写字母数字后缀，`expiresAt` 为 `null`，不发欢迎邮件；显式 `localPart` 冲突报 409 不换随机名；`domain` 与 `domainId` 冲突报 400。
  - 小时配额受 `agent_create_per_hour` 限制（含 0 关闭），软删不归还当小时次数，`sweep` 清理过期 agent 小时桶，不占主邮箱配额。
  - 域名 `allow_agent_create` 关闭拒绝创建（不影响别名开关），`agent_domain_ids_json` 白名单收窄与损坏 fail-closed 生效。
  - 专用 Agent Key（`scope='agent'`）调用真实路由处理器：`GET/POST/DELETE /api/v1/mailboxes`、`GET/PATCH /api/v1/messages`、`POST /api/v1/send`、`GET /api/v1/domains` 与附件下载均按作用域隔离（非 Agent 邮箱 403、越界附件 404）；API 路由发信传 `channel: 'api'`，`sendMail` 在面板/Telegram/缺省通道下发 Agent 邮箱一律 403 且不写 `outbound_request`。
- `POST /api/v1/aliases`（addy.io 兼容）→ 指定域名和缺省域名都返回 201，带 `data.email`；不可用域名 400；`OPTIONS` 预检 204。
- `sweep` 无密钥 401，带 `CRON_SECRET` 返回统计。
- 关闭域名的「允许新建别名邮箱」→ 创建 temp 返回 400，创建 permanent 仍 201。
- Telegram：绑定码一次性消费、绑定/改推送范围/解绑正确；Webhook 无 Secret 401、坏 JSON 400、合法 update 200、重复 `update_id` 只落一条。

> 七家完整服务商和 Cloudflare Email Routing 还没全部做过真实收发联调，手上没有各家的 Key 和域名。目前只验了适配器契约和错误映射；真实链路只在 Resend 用假 Key 打过一次（见上）。上线前按 [resend](./providers/resend.md) / [unitpost](./providers/unitpost.md) / [ahasend](./providers/ahasend.md) / [groundmail](./providers/groundmail.md) / [mailtrap](./providers/mailtrap.md) / [plunk](./providers/plunk.md) / [reloop](./providers/reloop.md) / [cloudflare](./providers/cloudflare.md) 每家各走一遍闭环，别跳。

## 3. 未实现

| 项            | 说明                                                                                                |
| ------------- | --------------------------------------------------------------------------------------------------- |
| 管理员读信 UI | 不提供；`admin_can_read_mail` 列仅因 SQLite 迁移约束保留，已废弃                                    |
| 邮箱变更验证  | 改地址要走的验证流程没做。找回密码已经有了（`/forgot-password`、`/reset-password`，走系统邮件通道） |
| Telegram 群组 | 只支持私聊；回复推送已支持发信                                                                      |

## 4. 已知风险与运维注意

带「Resend」字样的两条是 Resend 特有的问题，其它服务商的坑写在各自接入文档里：

| 风险                          | 影响                               | 对策                                                                           |
| ----------------------------- | ---------------------------------- | ------------------------------------------------------------------------------ |
| Resend Webhook 是团队级       | 同团队其他应用事件也会打进来       | 按收件域过滤，非本站 `ignored`                                                 |
| 无法 SMTP 退信                | 陌生地址发信只能丢弃               | 墓碑表可查；文案如实说明                                                       |
| 别名域信誉                    | 容易被滥用注册，投诉多了会打挂域名 | 主域和别名域分开；投诉 5 次/7 天自动关闭域名发件；新账号有发件冷却             |
| Resend 速率约 2 req/s         | 并发发件 429                       | 429/408 返回 provider_retryable，用同一幂等键重试                              |
| 套餐域名/日发量限制           | 超额 403/429                       | 上线前核对套餐；后台观察错误                                                   |
| Turso 网络延迟                | 列表变慢                           | 冗余 `userId`、覆盖索引、`batch` 写入、列表不查正文                            |
| 远程事务限制                  | 多表写入一致性                     | 只用 `batch`；计数类允许最终一致                                               |
| 动态 OAuth 需重建实例         | 多实例生效有延迟                   | 版本号 + 30s 轮询                                                              |
| 邮件 HTML XSS                 | 账号被劫持                         | 净化 + sandbox iframe + CSP，三缺一不可                                        |
| 别名邮箱到期邮件堆积          | 库膨胀                             | grace 后清正文、墓碑定期回收                                                   |
| Mailtrap / Plunk 验签无时间戳 | 抓包重放（去重记录 30 天后清理）   | Plunk 密钥头一旦泄露即可伪造来信：定期轮换端点密钥，优先选带时间戳签名的服务商 |
| 工作量证明不是验证码          | 愿意花 CPU 的脚本仍能注册          | 与按 IP 限流、新账号发信冷却叠加；被针对时再接 Turnstile 等第三方              |

## 5. 演示数据

`scripts/seed-demo.ts` 会写三条记录进去：

- 服务商「Resend 演示」，Key 是假的 `re_demo_key_not_real`
- 域名 `demo.asms2.local`，状态 `verified`
- 邮箱 `hello@demo.asms2.local`、`temp12345678@demo.asms2.local`

只给本地看界面用。**生产绝对不要跑**；真要接真实 Resend，先把服务商、域名、邮箱这三条记录删掉，否则演示域名会一直挂在列表里。

## 6. 需求决策

早期悬着的问题都按推荐值定了，下面这些结论不用再讨论：

- 别名邮箱：考察期内收到首封就永久保留，只收不发（站点开关可以放开）。
- Agent 邮箱（2026-12-28 定）：独立 `kind='agent'`，长期有效、固定 `agent-` 前缀；只经 API 创建与发件（网页面板与 Telegram 均不可发）；按等级小时配额限流（删除不归还当小时次数）与 `allow_agent_create` 域名开关 + 等级白名单约束；提供专用 Agent Key（`scope='agent'`）做最小权限隔离。
- 主邮箱：按用户总量算配额，删掉后地址冷却 30 天。
- 域名：一域一商，新建权限按域名、按类型各管各的。
- 权限：管理员默认读不到正文、不能代发，也不做邮箱共享。
- 实时性：SSE + 轮询兜底；多实例部署时事件总线不跨实例，靠轮询收敛。
- 前端：原定只做中文（2026-12-15 已完成三语化，见第 22 节），写信支持 Markdown（工具栏 + 预览），纯文本模式按空行转段落。
- Telegram：Webhook 接入（固定路径 + Secret 请求头）、绑定码 10 分钟一次性、只支持私聊、推送 best-effort。允许在 TG 里删别名邮箱，主邮箱和邮件不删。

## 7. 2026-11-21 安全审计修复

按审计报告逐项修。发布前要执行一次 `db:migrate`（0012），再跑 `scripts/purge-orphans.ts`：

- **管理员引导提权**：只按 `BOOTSTRAP_ADMIN_EMAIL` 精确匹配；开启邮箱验证时，必须验证完成后才提权。此前任意首个注册者都会被提权。
- **邮箱验证服务端强制**：新增 `requireVerifiedUser()`，收发 server fn、API Key、Telegram 机器人统一拦截；开启验证后，不再把存量密码账号批量标成已验证。
- **发信扇出**：`to + cc + bcc` 去重后合计 ≤20，cc/bcc 也校验格式；附件校验 base64、文件名和类型；发件 HTML 入库前同样净化。
- **API Key**：插件统一配置 120 次/分钟（原默认每天 10 次），前端创建不再传 server-only 字段；绑定单邮箱的 Key 只能看该邮箱，不能新建邮箱或别名。
- **Telegram**：封禁 / 未验证账号只允许解绑，推送停止；内部错误不再回显给用户。
- **收件路由**：停用邮箱、关闭收件的域名、非域名绑定服务商推来的邮件都进 `unrouted_message`；非法时间戳退回当前时间。
- **清理任务**：删邮件显式删正文和附件（不依赖外键级联）；回收站按 `trashed_at`（移入时间）过期。
- **Webhook**：停在 `received` 超过 5 分钟的事件允许重投重跑；投递状态只单向推进；Mailtrap 兜底去重键加入请求体哈希；未知服务商类型直接报错。
- **服务商配置**：API 基地址须为公网 https（开发态放宽），修改地址必须同时重填 Key。
- **其它**：全站安全响应头、登录/注册/找回密码按 IP 限流、生产不再信任 localhost 来源、搜索 `LIKE` 转义通配符。

## 8. 2026-11-21 防滥用补充（迁移 0013）

- **人机校验**：自托管工作量证明（协议同 ALTCHA），保护注册、密码登录、找回密码、重发验证邮件；不依赖第三方服务，也不用放行外部脚本。站点设置可关，难度用 `POW_MAX_NUMBER` 调。
- **限流持久化**：Better Auth 限流计数改存 `rate_limit` 表，多实例共享。
- **新账号发信冷却**：默认注册后 24 小时内不能发信（管理员除外），站点设置可改，0 为关闭。
- **页面 CSP**：nonce 版 `script-src`，生产默认 enforce，可用 `CSP_MODE` 切到 report-only / off。
- 顺手修了后台「站点地址」保存不生效的问题（前端漏传 `siteUrl`）。

## 9. 2026-11-22 审计问题修复

- **发信幂等**：新增 `outbound_request`，发送请求先落库；同一幂等键的并发请求只允许一个进入服务商派发。超时/5xx/网络错误进入 `uncertain`，429/408 退款并进入可同键重试的失败态。API 支持 `GET /api/v1/send` 查询状态。
- **邮箱配额**：新增 `mailbox_quota`，主邮箱上限和别名邮箱每小时 20 个改为原子预占；删除 permanent 归还配额，别名配额保留到小时桶过期。
- **随机地址**：默认别名邮箱前缀改为 Web Crypto 生成的不透明随机串，姓名+生日样式仅在显式 opt-in 时使用。
- **API 校验**：`/api/v1/*` 用 Zod 运行时校验、限制请求体大小；非法 JSON/类型/分页参数返回 400，不再落入 500。
- **Telegram**：`telegram_update` 增加处理状态/尝试次数；失败更新返回 5xx 并允许重投，成功才标记 processed；回调只接受私聊。
- **后台与清理**：删服务商时显式删关联 Webhook 端点；日志分页步长统一；移除从未实现的“管理员查看正文”开关；sweep 增加发信请求退款对账与 7 天幂等窗口清理。
- **迁移**：0014/0015 支持从 0013 存量库升级（旧邮箱配额回填、历史 Telegram 记录标记 processed、孤儿 Webhook 清理）。
- **工程门**：新增 `tests/audit-regression.ts`、`.prettierignore`、CI（tsc/lint/prettier/build/迁移回归）；格式化与类型门已通过。

## 10. 2026-11-23 全量审计修复

- 邮箱软删后 `(domain_id, local_part)` 唯一索引改成普通索引，冷却期结束后地址可以重新注册；唯一约束错误递归识别，重复地址返回 409。
- 删别名邮箱不再归还小时配额，免得“创建 20 个、删掉再建”绕过限流；sweep 只清理 permanent 孤儿配额。
- 封禁/未验证用户的面板请求改为无 cookieCache 校验；入站与 Telegram 推送同样拦截封禁/未验证账号。
- 429/408 发件失败改为 `provider_retryable`，退款并允许同一幂等键重试；跨日 pending 请求按实际扣额日期退款。
- 修正域名选择开关、确认密码、别名邮箱发信、归档/垃圾邮件入口、前缀配置与移动端邮箱分页。
- 登录方式按“可用”校验，防止启用缺字段的 OAuth；禁止封禁自己/最后一个管理员。
- 原始 HTML 不再入库；发件 payload 只存附件元数据；日志只记脱敏错误摘要；显示名过滤 CR/LF 与分隔符。
- 投诉达到 5 次/7 天自动关闭域名发件并写审计；API 响应显式 no-store；Webhook/Telegram/Cron 方法语义收紧。
- 新增回归：软删复用、重复地址 409、别名配额、429 同键重试、显示名净化。

## 11. 2026-11-23 测试与死代码清理

- **回归脚本**：移掉 `tests/audit-regression.ts` 与 `test:audit` 脚本，CI 只留 tsc / lint / prettier / build 四道门。
- **未引用模块**：删掉从未被入口引用的 BoardUI 组件（announcement、combobox、command-palette、date-picker、file-upload、kbd、meter、pagination、popover、progress、radio、search-field、table、tabs、tag-group、button-group、badge 兼容层），以及 `db/index.ts`、`server/telegram/index.ts` 两个没人导入的 barrel 和 `integrations/better-auth/header-user.tsx`。需要时用 `npx boardui@latest add <name>` 重新安装。
- **图标按钮提示**：重新安装 BoardUI 的 `tooltip`（`src/components/base/tooltip`），通过 `WithTooltip` 给 `IconButton`、`CloseButton`、`Button`/`ButtonLink` 的图标按钮、`SocialButton` 图标模式以及原生图标按钮（主题切换、星标、标签移除、域名拖拽手柄、下拉触发器）统一加悬停/聚焦提示；提示文案默认取 `aria-label`，可用 `tooltip` 覆盖。
- **无调用方的导出**：`renameMailboxFn` / `updateMailboxProfile`、`getSendStatusFn`、`listProviders`、`InboundEnvelope`、`SsoOverview`、`CodedError`、`encodePowSolution`、`IconLinkButton`、`TemplateMenuProvider` / `useTemplateLanguageSelector`、三个未使用的 chevron 图标、`MENU_DIVIDER_COMPACT`。
- **依赖**：移除 `@tanstack/react-table` 与 `@internationalized/date`；后者仍随 `react-aria-components` 作为传递依赖安装。

## 12. 2026-12-09 测试、附件下载、全文检索、会话线程

发布前要跑一次 `db:migrate`（0019 附件存储、0020 全文索引，后者会回填存量邮件）。

- **测试**：恢复行为测试，改用 vitest（`bun run test`），CI 在 build 前执行。每个文件用独立的临时库，从零跑全部迁移。覆盖：配额原子预占/退款、软删复用、Svix 验签与防重放、幂等发送（重放、并发、429 同键重试、4xx、5xx 不确定）、Webhook 去重与路由、S3 签名（对齐 AWS 官方示例）、全文检索、会话归并。
- **附件下载**：后台「附件存储」配置 S3 兼容存储（AWS S3 / R2 / MinIO / OSS），保存开启前做一次写-读-删探测，Secret 加密存储。`GET /api/attachments/:id` 校验归属后首次从服务商拉取并转存，之后返回 5 分钟预签名链接；可渲染类型（html/svg/js）强制按二进制下载。
  - 支持：Resend（含填了自定义 `apiBaseUrl` 的兼容网关）、UnitPost、Mailtrap、Reloop、Groundmail（按序号 `att_N` 对应，依赖取件顺序稳定）、AhaSend（附件只在 Webhook 里，开启存储后入站即转存，开启前的邮件补不回来）。
  - 不支持：Plunk（服务商不提供附件）。
  - **真实链路尚未联调**，上线前每家各收一封带附件邮件实测。
- **全文检索**：`message_fts`（FTS5 trigram），索引主题、发件人、正文前 10 万字；本地和 Turso 都验证过可用（`scripts/probe-fts.ts`）。主题/发件人仍走 LIKE，查询 ≥3 字符时再并入正文 FTS；输入按短语转义，不暴露 MATCH 语法。清理任务删邮件时同步删索引，并兜底清理无对应邮件的孤儿索引行。
- **会话线程**：`thread_key` 取会话根 Message-ID（References 首项 → In-Reply-To → 自身 Message-ID），都没有时退回「发件人|去掉 Re/Fwd/回复/转发 的主题」。本站回复会带由幂等键派生的稳定 Message-ID 与 In-Reply-To / References，对方回信能归回同一会话。阅读页在会话多于 1 封时列出全部（不含回收站，最多 50 封）。历史邮件的 thread_key 不回填。

## 13. 2026-12-09 会话分页、后台图表、黑名单扩展、Telegram 回复、拆分

发布前要跑 `db:migrate`（0021 会话索引、0022 收件规则、0023 Telegram 推送映射）。

- **按会话分页**：列表每页最多 30 个会话，代表行取会话内最新一封匹配邮件；`threadCount` 跨文件夹、不含回收站；`threadUnread` 任一未读即加粗。新增 `(user_id, thread_key)` 索引。大文件夹翻页成本高于按邮件分页。
- **后台图表**：概览页新增近 14 天收发量（按站点时区，标出投诉日）和服务商发件失败率（退信/失败/抑制，>5% 标红），零依赖 SVG。
- **黑名单扩展**：精确地址 / 域名（含子域名）/ `*` 通配三种，添加时自动识别；通配匹配不走正则，防 ReDoS；拒绝 `*`、`*@*` 这类全通配。新增收件规则（发件人 + 可选主题关键字 → 归档 / 星标 / 已读 / 回收站），多条叠加、回收站优先，每人 100 条。
- **Telegram 回复**：回复机器人推送就能回信（不支持新写邮件）；收件人优先 Reply-To，主题自动 `Re:`，归入同一会话；幂等键由 chat_id + message_id 派生，重推不重发；封禁、验证、别名邮箱、配额、冷却规则照旧。仅文字，≤10000 字。见 [telegram](./telegram.md) 第 9 节。
- **拆分**：`src/server/fns/admin.ts`（1885 行）按领域拆到 `src/server/fns/admin/*`，原文件只做再导出，调用方不变。
- **待实测**：界面（会话列表、图表、黑名单设置页）还没在浏览器验收；Telegram 回复没用真实机器人联调；历史邮件的 `thread_key` 没按新规则回填。

## 14. 2026-12-10 用户等级、自动升级与升级码

发布前要跑 `db:migrate`（0024 等级体系、0025 自动升级与升级码）。完整设计见 [levels.md](./levels.md)。

- **等级体系**：配额、可用域名、附件开关从「逐用户手配」挪到 `user_level` 上；解析优先级为个人覆盖 > 等级 > 站点兜底。新注册用户自动拿默认等级，存量用户在 0024 里统一挂到默认等级。
- **能力解析按 userId 读库**：新增 `resolveUserCapabilitiesById()`，发件、建邮箱、配额展示一律以数据库为准。Telegram 回信这类手工拼装 `SessionUser` 的入口曾漏传 `levelId`，额度回落到默认等级，改成按 id 解析后从根上堵住。
- **降权立即生效**：`bumpLevelsVersion()` 写版本号的同时清掉本实例缓存，不再留最多 10 秒的旧能力窗口。
- **白名单 fail-closed**：域名白名单 JSON 损坏时按「拒绝全部域名」处理并记日志，不再回落成「不限制」；管理端标记损坏，不重新选择就禁止保存。
- **口径统一**：升级路径按解析后的等级计算（跟随默认等级的用户不会再看到默认等级本身）；默认等级人数把 `level_id` 为空的跟随用户也算进去。
- **自动升级**：等级可配「停留 N 天后自动升级到某个更高等级」，计时从 `user.level_since` 开始。执行有两条通道——每分钟 sweep 批量处理（每等级单轮 200 人）与能力解析时的兜底检查（未到期零写库），所以没配外部 cron 也不会漏。目标等级必须排序严格更高，避免两级互指成环。
- **升级码**：管理员创建（目标等级、使用次数上限、生效与失效时间、自定义码、备注），用户在个人设置页兑换。判定顺序为限流 → 启用 → 时间窗 → 剩余次数 → 目标等级有效 → 高于当前等级；每人每码一次，只升不降。次数与改级都带 WHERE 守卫，抢不到的一方做补偿回滚。兑换限流 10 次/10 分钟，码是 16 位去混淆字符、明文存储。
- **测试**：`tests/db/levels.test.ts`（能力解析、缓存失效、白名单、升级路径）、`tests/db/level-upgrade.test.ts`（自动升级与升级码兑换）、Telegram 回信按实际等级解析的回归；发件测试改为把额度写进数据库。
- **待实测**：管理端等级页、升级码页与个人设置的兑换区还没在浏览器验收；自动升级没在真实 cron 调度下观察过。
- **上线注意**：0025 把 `level_since` 回填为 `created_at`，一旦给默认等级配了自动升级，存量用户可能立刻满足条件并被批量升级；0024 的默认等级固定 5/20/5，站点自定义配额对存量用户不再生效（配额一律以等级为准）；白名单 JSON 损坏会让对应等级立即不可用任何域名，上线前扫一遍 `user_level` 的两个 JSON 列。

## 15. 2026-12-10 设置页拆分与账号注销

无新迁移。本地库如果还停在 0024，会因为缺 `level_since` 让注册接口 500，先跑 `db:migrate`。

- **设置页拆分**：`/settings/profile` 一页拆三页——`profile`（昵称 + Telegram）、`level`（配额与等级 + 升级码兑换）、`security`（邮箱验证、Passkey、修改密码、登录设备、第三方账号、注销账号）。导航加两项；OAuth 绑定回跳从 `/settings/profile` 改为 `/settings/security?linked=…`，该路由 `validateSearch` 接 `linked` / `error`，用完清掉。
- **账号注销**：三步确认 + 服务端独立校验（确认数、邮箱比对、密码 `verifyPassword`、最后一个未封禁管理员保护），写审计 `account.self_delete`。设计见 [architecture.md](./architecture.md) §5.8。
- **清理逻辑抽公共模块**：`server/mail/purge.ts`（`purgeMessages` / `deleteInChunks` / `emptyPurgeCounters`）从 `jobs/sweep.ts` 抽出，sweep 和注销共用；`server/account/purge.ts` 负责按依赖顺序删表，不依赖外键级联。
- **验证**：ego lite 跑通注册 → 登录 → 三页渲染 → 三步注销；注销前埋 1 邮箱 1 邮件，注销后 user/account/session/mailbox/message 全为 0，审计落库、跳转 `/login`。门禁 tsc / eslint / prettier / vitest（22 文件 199 用例）全绿。
- **待实测**：最后管理员保护只有代码路径，没造管理员账号实测；升级码兑换区只做了渲染验证。

## 16. 2026-12-10 下一轮施工（P0 + 客户端 + 运维）

无新迁移；`app_meta` 复用现有表。各项结果见下。

- **P0 修复**：Webhook 超限改为 413 并写 `webhook_event(failed, payload_too_large)`；`uncertain` 发件可按幂等键查询并在设置页列出；停用的别名邮箱纳入过期回收；底部回复补 `inReplyTo`；`Reply-To` 用于回复目标；发件附件不再伪装可下载；附件下载复用邮箱可见性；会话取最近 50 封并返回总数；线程计数过滤不可见邮箱；引导管理员无条件要求邮箱验证；停用邮箱可读可删。
- **客户端**：写信支持附件与密送；回复全部/转发；新写信草稿存本机并可恢复/清除；侧栏星标/未读视图；列表计数、轮询、未读同步、阅读器滚动修正；落地页与条款文案对齐。
- **运维**：新增公开 `GET /api/health`（DB 状态、uptime、上次 sweep）；sweep 加 60 秒 `app_meta` 租约与运行快照；cron 并发触发跳过；失败 Webhook 10 次后转 `ignored`；签名密钥损坏返回 401；登录设备标注当前设备；后台日志枚举中文化。
- **验证**：`tsc` / `eslint` / `vitest`（25 文件 225 用例）/ `build` 全绿；`/api/health` 本地实测 200（DB up）。浏览器端的附件、草稿、星标/未读、回复全部/转发还没做自动化验收。

## 17. 2026-12-10 SSE 与页面拆分

无新迁移；SSE 用进程内事件总线，没加 `user_event` 表。

- **SSE**：`GET /api/events` 走会话鉴权，每用户最多 3 条、全局 500 条连接，20s 心跳，`Last-Event-ID` 尽力重放；`ingestInbound`、发件 finalize、投递状态回写、邮箱创建/删除发布事件；前端 `useMailEvents` 只做 query 失效，SSE 正常时列表/邮箱轮询降为 60/120 秒，断线恢复原间隔。`/api/health` 返回 `sse` 状态；`SSE_ENABLED=0` 可关闭。
- **页面拆分**：`settings.security` 拆为 44 行路由壳 + 5 个 Section；`message-reader` 拆出 toolbar/header/body/attachments/thread 与 `reader-utils`；`admin.providers` 拆出 5 个 Modal + 常量（路由 505 行）；`admin.auth` 拆出 modals/domain panel/callback/constants（路由 337 行）；`admin.levels` 拆出 card/editor/picker/form（路由 171 行）；landing exhibits 拆为 shared + 5 文件；api-docs 拆出 parts。
- **验证**：`tsc` / `eslint` / `prettier` / `vitest`（27 文件 230 用例）/ `build` 全绿；`/api/events` 未登录实测 401，`/api/health` 返回 sse enabled。浏览器端的 SSE 实时刷新、多标签/断线重连还没做自动化验收；多实例实时仍走轮询兜底。

## 18. 2026-12-10 命令面板与 EML/MBOX 导出

无新迁移。

- **命令面板**：`AppShell` 内置 `⌘K`，支持文件夹/邮箱跳转、写信、新建邮箱、主题切换、设置与管理入口、邮件关键词搜索兜底；命令按角色过滤，写信用 window 事件通知 MailShell。
- **EML/MBOX**：新增 `GET /api/messages/{id}/eml` 与 `GET /api/mailboxes/{id}/export?format=mbox`；正文 `multipart/alternative`，S3 已转存附件写入 `multipart/mixed`，未转存附件省略并写 `X-ASMS2-Export-Note`；单邮箱上限 5000 封。阅读器与邮箱管理页加入口，`docs/api.md` 已补。
- **验证**：`tsc` / `eslint` / `prettier` / `vitest`（28 文件 235 用例）/ `build` 全绿；浏览器端命令面板键盘操作和真实大邮箱导出还没自动化验收。

## 19. 2026-12-10 配额与前缀长度完全以等级为准

> 本节的前缀最长长度与新账号发信冷却已在第 20 节调整：最长固定 32 位、冷却改为等级发件开关。

发布前要跑 `db:migrate`（0027 给 `user_level` 加前缀最短长度与新账号发信冷却，0028 再加前缀最长长度；均回填站点原值）。

- **站点设置下线**：`/admin/site` 移除默认主邮箱上限、默认每日发件上限、默认别名邮箱每小时创建数、新账号发信冷却、主/别名前缀最短长度、前缀最长长度七项；`adminUpdateSettingsFn` 也不再接受这些字段。对应 `site_settings` 列保留并标 `@deprecated`（不删列），能力解析不再读。
- **等级新增四项**：`permanent_prefix_min` / `temp_prefix_min` / `prefix_max` / `new_account_send_cooldown_hours`，管理端等级卡片与编辑器可配；升级路径文案按「越小越宽松」把前缀最短长度与发信冷却、按「越大越宽松」把前缀最长长度计入提升/降级提示。
- **执行侧**：建邮箱与随机前缀（面板、API、Telegram）按等级长度区间校验和生成；发件冷却改读等级；公开站点配置不再下发前缀长度，创建弹窗从 `getQuotaFn` 取当前等级值。
- **前缀长度全部下沉**：站点 `prefix_max` 也移入等级（0028 迁移并回填），保存等级时保证最短不超过最长；`/admin/site` 不再有前缀长度设置。
- **验证**：`tsc` / `eslint` / `prettier` / `vitest`（30 文件 255 用例）/ `build` 全绿；新增「站点配额不再影响能力解析」回归用例。浏览器端的等级编辑与创建邮箱弹窗还没做自动化验收。

## 20. 2026-12-11 固定前缀上限与等级发件/附件开关

发布前要跑 `db:migrate`（0030 给 `user_level` 加 `allow_send` / `allow_send_attachments`）。

- **前缀最长固定 32 位**：移除等级与站点的 `prefix_max` 配置入口，统一用 `PREFIX_MAX_LENGTH`；原列保留并标 `@deprecated`。最短长度 `permanent_prefix_min` / `temp_prefix_min` 取消 3 / 8 的硬编码下限，管理员可在 1–32 之间自由设置。
- **移除新账号发信冷却**：删掉 `assertSendCooldownPassed` 与 `new_account_send_cooldown_hours` 的能力解析；发件改由等级开关 `allow_send` 控制（默认允许），关闭后 `sendMail` 直接 403。
- **新增发送附件开关**：`allow_send_attachments`（默认允许）只控制发信附件，与接收附件 `allow_attachments` 分开；关闭后带附件的发信 403，纯文本不受影响。
- **管理端**：等级编辑器改为「前缀最短长度 × 2 + 允许发信 / 发送附件 / 接收附件」；等级卡片和个人设置等级页同步展示；写信弹窗按等级禁用发送或添加附件并给出提示。
- **升级路径**：`allow_send` / `allow_send_attachments` 的开关变化计入提升/降级提示，不再出现冷却与最长前缀条目。
- **验证**：`tsc` / `eslint` / `prettier` / `vitest` / `build` 全绿；新增等级关闭发信、关闭发送附件两条发信测试，以及最短长度可设为 1 / 2 的能力解析用例。浏览器端的等级编辑与写信弹窗还没做自动化验收。

## 21. 2026-12-14 全量审计修复

2026-12-14 做了一次全量审计，逐项修复，摘要如下。发布前要跑 `db:migrate`（0032 性能索引）。

- **引导管理员**：验证邮件对 `BOOTSTRAP_ADMIN_EMAIL` 候选账号无条件发送，修复默认配置下永远无法提权的问题；`/verify-email` 对该账号开放重发入口。
- **安全**：用户级反垃圾 Base URL 复用 SSRF 校验并禁止跳转/回显响应体；修改 Base URL 必须重填 Key；账号注销显式删除 `spam_filter`；拦截 Better Auth 通用 `/unlink-account` 对 credential 的解绑；恢复敏感端点会话新鲜度（设备列表改走自建 server fn）；密码重置撤销 API Key 与 Passkey；地址冷却期按墓碑自身类型计算。
- **发件**：每次派发重新校验域名/服务商；408 归为可重试；sweep 退款失败回滚资格；新增 `submitted`/`uncertain` 恢复通道。
- **数据与缓存**：邮件头按字段截断后序列化；SSE 重连带 `Last-Event-ID`、失败后不永久放弃；补齐 send/mailbox/mail.changed 的失效；设置/等级/认证缓存在 TTL 到期后强制重载；sweep 租约加 owner token 并每小时才做一次 FTS 孤儿清理。
- **UI/UX**：写信 Tab 不再截获焦点；修复 `⌘K` 冲突与命令面板跨路由丢失；发送晚返回不再关闭新窗口、网络错误进入待确认；管理端高风险操作加确认与 pending 复位；Switch 补可访问名称；暗色次级/三级文本对比度提升；创建邮箱错误态、命令面板滚动淡出、主区域 landmark 等。
- **运维/测试**：生产环境启动校验必需变量与占位值；CI 用 production 构建并冒烟启动 Node 产物；移除 `db:push`/`db:pull`；seed-demo 拒绝远程库；purge-orphans 远程库需 `--yes`；新增注销、SSRF、租约回归测试与性能索引。

## 22. 2026-12-15 i18n 收尾与类型债清理

无新迁移（0033 `telegram_link.locale` 已随三语迁移加入）。

- **类型债**：`NAMESPACES` 补齐 `mail` / `developer` / `marketing`（之前遗漏导致 `t` 类型不完整）；新增 `src/i18n/types.ts` 提供 `TranslationKey<Ns>`、`ArrayTranslationKey<Ns>` 与 `Translate<Ns>`；UI 与路由里的 i18n `as never` 全清掉，改为给 key 映射表、辅助函数参数标类型；`auditActionKey` 未知 action 返回 `null`，由调用方回退显示原始 action。
- **残留硬编码**：写信状态时间改用本地化模板 `compose.statusAt` 并按当前语言格式化日期；用户日志列表分隔符改用 `userLog.listSeparator`；Telegram 通知的标签冒号改用 `telegram.labels.separator`（英文不再出现全角冒号）。
- **测试**：新增 `tests/unit/i18n-locales.test.ts`（三语 key 集合、叶子非空、插值变量一致、命名空间覆盖）、`tests/unit/i18n-behavior.test.ts`（locale 归一、`Accept-Language` 解析、实例隔离、系统邮件与 Telegram 文案跟随语言）、`tests/unit/i18n-server.test.ts`（cookie 优先于请求头、非法值回退、请求上下文缺失回退）。
- **文档**：README、`docs/status.md`、`docs/development.md` 同步三语支持与 i18n 开发约定，移除指向不存在文件的链接（`docs/audits/`、`docs/next-build.md`）。

## 23. 2026-12-16 Gmail 风格写信窗口

无新迁移。

- **悬浮窗口**：写信从居中 Modal 改为右下角悬浮窗口（`compose-window.tsx`），支持同时打开多封：同一时间只展开一封，其余按最小化标题条堆在原窗口上方；可最小化、全屏、保存并关闭。手机端（<640px）自动铺满可用视口，隐藏全屏按钮。
- **字段与工具栏**：发件人选择、收件人、抄送、密送、主题改为内联行；收件人用 `TagGroup` chips，逗号、分号、换行或回车确认，最后一个输入片段在失焦/提交时自动确认，按邮箱地址去重。抄送/密送链接按需展开。正文仍支持 Markdown / 纯文本，格式工具栏收到底栏的字体按钮里，预览与更多选项（Markdown / 纯文本切换）在底栏；`⌘/Ctrl+Enter` 发送。附件仍在底栏添加，以文件 chip 展示。
- **草稿**：本机草稿改为按窗口 id 分别存储（`asms2:compose:draft:v2`），同一用户能并存多份；回复/转发窗口也保存草稿，避免覆盖；旧版单草稿键会自动迁移。附件内容不写入 `localStorage`。发送成功删对应草稿，关闭/最小化立即 flush。
- **测试与验收**：新增 `tests/unit/compose-recipients.test.ts`、`tests/unit/compose-drafts.test.ts`。`tsc` / `eslint` / `vitest` / `build` 通过。浏览器实测了多窗口堆叠、最小化/恢复/全屏、草稿恢复、收件人 chips、抄送、预览、Markdown/纯文本切换、附件添加、暗色和 390px 移动端；这轮没点真实发信（不想消耗额度），发送链路沿用原有的 `sendMailFn`。

## 24. 2026-12-16 主邮箱发件名

无新迁移，沿用 `mailbox.display_name`（主邮箱存发件名，别名邮箱仍是 addy.io 备注）。

- **面板**：`/settings/mailbox` 的每个主邮箱新增发件名编辑入口，留空即清空；列表展示当前生效的发件名并标出是否为默认昵称。新建主邮箱弹窗也可选填发件名。
- **服务端**：新增 `updateMailboxSenderNameFn`（`requireVerifiedUser`，按 `userId` 校验归属），只允许改主邮箱；保存前去掉首尾空白，最长 60 字符，空值存 `NULL`。发信时 `from.name` 取 `displayName?.trim() || user.name`。
- **API**：`POST /api/v1/mailboxes` 的 `displayName` 语义与面板一致，文档已补；别名邮箱仍用这个字段存 addy.io 备注。
- **测试**：新增 `tests/db/mailbox-sender-name.test.ts`（设置 / 清空 / 别名拒绝 / 越权拒绝），发件测试补充默认昵称与自定义发件名、空白回退。

## 25. 2026-12-16 邮箱切换弹层视觉对齐与快捷键

无新迁移。

- **弹层视觉**：`src/components/base/command-palette/command-palette.tsx` 的搜索框、列表行、分区标题与底栏对齐全局命令面板：640px 面板、36px 搜索框、`background-full` 表面、12px 行内边距、`foreground-icon-quaternary` 图标与 `background-secondary-hover` 高亮；邮箱弹层底栏补上方向键 / 回车 / Esc 快捷键提示，保留「管理邮箱」与分页加载。
- **快捷键**：`MailShell` 新增 `⌘/Ctrl+Shift+K` 打开邮箱弹层，侧栏入口显示 `⌘⇧K`；侧栏在桌面与移动抽屉各挂一份时，只让可见的那份打开弹层。全局命令面板的 `⌘K` 不再响应 Shift 组合，免得两个弹层同时冒出来。
- **文档**：README、`docs/architecture.md` 同步快捷键与弹层说明。
- **验证**：`tsc` / `eslint` / `prettier` / `vitest`（42 文件 324 用例）/ `build` 全绿；浏览器实测邮箱弹层的面板、搜索框与行样式对齐命令面板，`⌘⇧K` 只打开邮箱弹层、`⌘K` 只打开命令面板，过滤与 Enter 选择正常。

## 26. 2026-12-21 反垃圾决策模型处理记录

发布前要跑 `db:migrate`（0035 新增 `spam_decision`）。

- **记录**：收件链路启用反垃圾后，`decideSpamForUser` 每次调用都会写一条 `spam_decision`（发件人、主题、模型、概率、结果 `ham/spam/trash/archive/reject/error`、脱敏错误信息）；模型超时、网络/响应格式错误或 Key 解密失败记为 `error`，仍按原逻辑放行。记录写入失败只记日志，不影响收件。
- **页面**：个人设置 → 反垃圾新增「决策模型处理记录」，按时间倒序分页展示最近 30 天记录（每页 20 条），显示时间、主题、发件人、概率、模型与处理结果，支持刷新。手动「测试模型」不写入记录。
- **清理**：sweep 按 30 天保留期分批删除 `spam_decision`；账号注销显式删除该用户的记录。
- **测试**：新增 `tests/db/spam-decision.test.ts`（ham / 命中动作 / 请求失败 / 分页与用户隔离），账号注销用例补充记录清理断言。

## 27. 2026-12-24 审查修复与 Cloudflare 本地闭环测试

无新迁移。依赖变更：`better-auth`、`@better-auth/api-key`、`@better-auth/passkey` 升级到 `1.7.32`（用 bun）。

- **别名冷却期起算**：`sweep` 对过期别名做墓碑化时 `deletedAt` 改为实际删除时刻，不再回推 `graceCutoff`。此前当 `tempGraceMinutes >= tempCooldownHours * 60` 时，冷却期会在墓碑化瞬间归零、地址立即可被重新注册。
- **多收件人路由**：`ingestInbound` 从命中候选里选第一个「可投递」的邮箱，前面已过期（grace 期内未墓碑化）或被停用的邮箱不再把后面的有效收件人一起拖进 `unrouted`；所有候选不可投递时按第一个候选原因返回，保持单收件人原因码不变。
- **SSRF IPv6 校验**：`isPrivateHost` 改为完整 IPv6 分组解析，补齐 `fe80::/10`（不再只匹配 `fe80` 前缀）、`::/96`（含 WHATWG 压缩后的 IPv4-compatible 如 `::7f00:1`）、站点本地 `fec0::/10`、组播 `ff00::/8`，以及嵌入私网 IPv4 的 NAT64（`64:ff9b::/96`）和 6to4（`2002::/16`）地址；解析失败的含冒号地址 fail closed。
- **Cloudflare 适配器**：`to` 只包含信封收件人和 MIME `To`（不再混入 `Cc`），修正 `to_json` 把抄送人显示成收件人的问题。
- **测试与验证**：
  - 新增 `tests/db/sweep-purge.test.ts`（grace ≥ cooldown 冷却回归）、`tests/db/webhook.test.ts`（多收件人跳过过期/停用候选、全不可投递原因码）3 条、`tests/unit/provider-url.test.ts`（IPv4/IPv6 SSRF 边界）6 条。
  - 新增 `tests/db/cloudflare-e2e.test.ts`：在 VM 中真实执行 `buildCloudflareWorkerCode()` 生成的 Worker JS，拦截其带真实 HMAC 签名的 `fetch` 请求送入 `processWebhook`，覆盖验签通过 → `postal-mime` 解析 → HTML 净化 → 别名首封永久保留（`retainedAt` 写入、`expiresAt` 置空）→ `to`/`cc` 分离 → 重投去重、错误密钥验签失败、超限 `setReject` 不外呼共 3 条。**注意**：这仍是本地闭环联调，不等于真实 Cloudflare 云端 Email Routing 投递；上线前仍需按 [cloudflare](./providers/cloudflare.md) 用真实域名部署 Worker 实测一次（§2 中「七家完整服务商和 Cloudflare 未全部真实联调」的结论不变）。

## 28. 2026-12-28 Agent 邮箱与 AI Agent 接入

发布前要跑 `bun run db:migrate`（0037 纯加列：`user_level.agent_create_per_hour` 默认 10、`user_level.agent_domain_ids_json` 可空、`domain.allow_agent_create` 默认开启；`mailbox.kind` 与 `mailbox_quota.kind` 只扩 TS 枚举，不重建表）。完整契约见 [api.md](./api.md)、[levels.md](./levels.md) 与 [architecture.md](./architecture.md)。

- **三种邮箱类型平行**：新增 `kind='agent'`，长期有效（`expiresAt` 恒 NULL，不套用别名首封保留考察期），固定 `agent-` 后接 1–26 位 `[a-z0-9]`（总长 ≤32）。按等级 `agent_create_per_hour`（默认 10/小时，0 关闭）走小时桶原子预占，删除不归还当小时次数，`sweepMailboxQuota` 清过期桶，软删墓碑由 sweep 按主邮箱保留期/冷却期硬删。域名侧用独立开关 `allow_agent_create`（默认开）与等级 `agent_domain_ids_json` 白名单（损坏 fail-closed）。
- **仅 API 创建与发件**：`POST /api/v1/mailboxes` 支持 `kind='agent'`（`localPart` 可省略随机生成，支持 `domain` 主机名或 `domainId`，两者冲突报 400）；`createAgentMailbox` 对显式 `localPart` 冲突报 409 不换随机地址。发信通过 `sendMail` 的 `channel` 参数区分：只有 `/api/v1/send` 传 `channel: 'api'`；面板 `sendMailFn`、Telegram 回复与缺省调用一律 403（`Agent 邮箱仅支持通过 API 发信`）。API 发信不受 `allowTempSend` 限制，只看等级 `allowSend` 与共享每日配额。网页端可读信、下载附件、导出、改发件名、软删；写信人下拉框不含 Agent，阅读器禁用回复/全部回复/转发并给出原因提示，Telegram 推送也不附回信提示。
- **专用 Agent Key 与 Prompt**：`metadata.scope='agent'` 写入 Better Auth API Key。`authenticateApiKey` 返回 `scope`（并兼容字符串 JSON metadata），新增 `assertApiKeyMailboxScope` / `assertApiKeyCanCreateMailbox` 纯函数守卫并在所有 `/api/v1/*` 与 `/api/attachments/:id` 路由接入；附件下载新增 API Key 头鉴权，越界附件按 404 返回防枚举。普通未绑定 Key 行为不变、也能用 Agent 邮箱。
- **补齐周边 API**：新增 `GET /api/v1/domains`（返回 `allowUserDomainChoice` 与可用域名列表，Agent Key 限查 `agent`）、`DELETE /api/v1/mailboxes?id=`、`PATCH /api/v1/messages`（`{ id, isRead }`）；`GET /api/v1/mailboxes` 支持 `kind` 过滤；`GET /api/v1/messages` 支持 `after`（ms 增量）并按 Agent Key 强制 `mailboxKind='agent'`；`/api/v1/send` 透传 `inReplyTo` 并在调 `sendMail` 前先校验发件邮箱作用域避免白扣配额。
- **UI 与 Prompt**：`/settings/api` 新增「AI Agent 邮箱接入」卡片（`src/components/developer/agent-access-panel.tsx`），可一键创建 Agent Key 并在生成时一键复制内嵌真实 Key 与站点地址的英文 Prompt（`src/lib/agent-prompt.ts` 的 `buildAgentPrompt`），平时可复制占位符模板；Key 列表对 Agent Key 显示紫色 `Agent` 标签，内部预览滚动区使用 `ScrollFade`。后台等级编辑器/卡片加 Agent 小时配额与域名白名单（含损坏禁保存），域名页加 `allow_agent_create` 开关与徽标，邮箱管理支持按 `agent` 筛选与标签显示。「创建邮箱」弹窗提供与主/别名平行的第三个标签「Agent 邮箱」，展示用途介绍并跳转 `/settings/api#agent`（不在弹窗内创建）。邮箱管理页、命令面板、邮箱切换弹层、Telegram 与 pushoo 通知标签同步适配（TG/push 的「仅主邮箱/仅别名邮箱」范围按 `notifyScope === kind` 精确匹配，不含 Agent，只有「全部邮件」推 Agent）。
- **落地页**：Hero 大标题改三行（`简单收发件， / 也支持别名邮箱 / 以及 AI Agent 专用邮箱。`），`heroDesc` 末尾与 `heroCaption` 补充 Agent 邮箱说明；在收件箱图版下方、别名章节之前新增独立 `<Section id="agent">` 与图版 `src/components/marketing/exhibits/agent.tsx`（`AgentExhibit`：左请求右响应 + 三步流程 + 底部说明条）。
- **测试与门禁**：新增 3 个测试文件共 33 个用例——`tests/unit/agent-access.test.ts`（前缀、Key 守卫、发件通道守卫、Prompt 与 schema）、`tests/db/agent-mailbox.test.ts`（DB 层创建/配额/白名单/发件通道 `sendMail` 实测不建 `outbound_request`）、`tests/db/agent-api-routes.test.ts`（真实路由处理器 + 临时库跑通各接口的 200/201/403/404 与附件 302，mock 存储预签名和 `sendMail`）。全量 `vitest` 51 文件 **401** 用例通过；`tsc --noEmit`、`eslint`、`prettier --check`、`bun run build` 全绿。
- **待实测 / 上线注意**：
  - 新 UI（等级编辑器新字段、域名新开关、创建弹窗第三标签、Agent 接入卡片与复制 Prompt、落地页新章节）做了类型与构建验证，**尚未在真实浏览器里逐页点击验收**。
  - Agent 邮箱的**真实服务商发件与外部收件闭环未联调**（本地测试未打真实邮件服务商）；上线后建议用专用 Agent Key 实际建一个 `agent-*` 邮箱，走一遍收验证码、API 回信与附件下载。
  - 默认迁移把 `agent_create_per_hour` 设为 10、`allow_agent_create` 设为开启：若希望灰度开放，上线后先把默认等级该项调为 0 或关闭非目标域名的开关。Telegram / pushoo 若希望只收 Agent 邮箱推送，目前推送范围只有 `all/temp/permanent` 三档，Agent 归在「全部邮件」内，尚未提供「仅 Agent」单独档位。

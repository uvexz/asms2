# asms2 文档

| 文档                                                 | 内容                                                                                  |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------- |
| [architecture.md](./architecture.md)                 | 定位与边界、模块划分、数据模型、权限模型、关键流程、前端方案、安全与关键决策          |
| [levels.md](./levels.md)                             | 用户等级与配额能力（含 Agent 邮箱小时配额与域名白名单）、自动升级、升级码             |
| [deployment.md](./deployment.md)                     | 环境变量、构建运行、Nginx、定时任务、备份回滚、观测与排障、托管平台入口               |
| [deploy/vercel.md](./deploy/vercel.md)               | Vercel 部署:Turso、函数请求体上限、外部 cron、Webhook 与验证                          |
| [deploy/cloudflare.md](./deploy/cloudflare.md)       | Cloudflare Workers 部署:workerd、`nodejs_compat`、Wrangler、外部 cron                 |
| [deploy/amplify.md](./deploy/amplify.md)             | AWS Amplify 部署:`amplify.yml`、Bun、SSR Compute、6MB 请求体                          |
| [deploy/edgeone.md](./deploy/edgeone.md)             | EdgeOne Pages 部署:Node 云函数、`.edgeone` 产物、构建变量与域名                       |
| [providers/resend.md](./providers/resend.md)         | Resend 接入步骤、Webhook 配置、发件规则、限制与排查                                   |
| [providers/unitpost.md](./providers/unitpost.md)     | UnitPost 接入：API Key、Receiving 与 MX、Svix 验签、发件规则                          |
| [providers/ahasend.md](./providers/ahasend.md)       | AhaSend 接入：Account ID、Conversation 发件、Routes 收件、Standard Webhooks 验签      |
| [providers/groundmail.md](./providers/groundmail.md) | Groundmail 接入：Resend 兼容发信、入站 MX 与 `Groundmail-Signature` 验签              |
| [providers/mailtrap.md](./providers/mailtrap.md)     | Mailtrap 接入：双基地址、批量 Webhook、`Mailtrap-Signature` 验签、Inbound 收件箱      |
| [providers/plunk.md](./providers/plunk.md)           | Plunk 接入：`/v1/send`、工作流 Webhook、共享密钥头、入站 catch-all                    |
| [providers/reloop.md](./providers/reloop.md)         | Reloop 接入：`/api/mail/v1/send`、`t=,v1=` 验签、inbox 回查正文、域名 API             |
| [providers/cloudflare.md](./providers/cloudflare.md) | Cloudflare Email Routing 接入：仅收件、Worker 代码部署、Standard Webhooks 验签        |
| [providers/vps.md](./providers/vps.md)               | VPS 自建 Go Agent：打包部署、配置同步、MX 直连收发、DKIM/DNS 验证与退信状态           |
| [api.md](./api.md)                                   | 对外 REST API、Agent 邮箱与 Agent Key 作用域、接入 Prompt、错误码、限流、Webhook 回调 |
| [telegram.md](./telegram.md)                         | Telegram Bot 绑定、命令交互、入站推送与排障                                           |
| [push.md](./push.md)                                 | pushoo 多通道推送（Bark / 飞书 / 钉钉 / Server 酱等）配置、安全与排障                 |
| [database.md](./database.md)                         | 迁移流程、本地 SQLite 与 Turso、SQL 约束、备份                                        |
| [development.md](./development.md)                   | 目录结构、别名、命令、质量门、改动流程                                                |
| [status.md](./status.md)                             | 已完成范围、已验证链路、未实现项、已知风险                                            |
| [ui-descriptions.md](./ui-descriptions.md)           | 面向用户的统一 UI 描述文案：主要页面、核心组件、交互行为、视觉层级与状态变化          |

项目级硬性约定在根目录 [AGENTS.md](../AGENTS.md)，UI 规则也写在里面。

> 后台「管理后台 → 发信服务」内置了**服务商配置文档弹窗**：页面顶部「配置文档」按钮、每张服务商卡片的「配置指南」、添加/编辑服务商弹窗、新建 Webhook 弹窗和 VPS「部署与同步」弹窗均可直接打开，无需去仓库翻 `docs/`。内容覆盖全部服务商（含 VPS Go Agent 的 amd64/arm64 安装、环境变量、Caddy/Nginx 反代、TLS 权限、同步与死信重放、排障表），支持 `zh-CN` / `zh-TW` / `en` 三语并按当前上下文预填示例地址。结构化内容位于 `src/components/admin/providers/guide/`（`content.<locale>.ts` + 共用命令 `snippets.ts`），改动服务商行为时须与 `docs/providers/*.md` 同步更新。

## 从哪看起

刚接手的话，先读 [architecture.md](./architecture.md) 的「定位与边界」。不弄明白"为什么不能退信"，后面一半的设计都会觉得别扭。然后看 [development.md](./development.md)，先把项目跑起来。

准备上线就按 [deployment.md](./deployment.md) 的顺序来：环境变量 → 迁移 → 构建 → Nginx → cron，别跳步。要部署到托管平台，从同一篇文档的「部署到托管平台」进对应教程。平台没有持久磁盘，请求体上限和 cron 限制也跟自托管不一样，先看那一节再动手。

收不到邮件大概率是某个具体服务商那边的问题，直接翻对应的接入文档，末尾都有排查一节。先确认 `dig MX` 指对了地方，再去看后台的 Webhook 日志和未投递记录。

要用 API 发信，或者要把 API Key 和 Prompt 交给 AI Agent 去建邮箱、收信、回信，看 [api.md](./api.md)。

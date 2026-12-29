# Vercel 部署

Nitro 预设 `vercel`，产物是 `.vercel/output`（Build Output API），默认跑在 Node.js 函数上。官方参考：[Nitro × Vercel](https://nitro.build/deploy/providers/vercel)、[Nitro Deploy](https://nitro.build/deploy)。

## 1. 先接受这三条前提

| 限制                | 影响                                                                                      |
| ------------------- | ----------------------------------------------------------------------------------------- |
| 函数没有持久磁盘    | `DATABASE_URL` 必须是 Turso 的 `libsql://` / `https://`;换成 `file:` 后每次冷启动都是空库 |
| 请求体默认 4.5MB    | 发信附件合计上限 10MB,base64 后约 13.4MB,会直接被平台拒绝(413),详见第 5 节                |
| 没有常驻进程和 cron | `/api/cron/sweep` 要外部调度;站点配置等进程内缓存只在单个实例有效                         |

除这三点外，`node:crypto`、Drizzle + libSQL、TanStack Start 的 SSR 都能直接在 Node 运行时跑，不用改业务代码。

## 2. 准备 Turso

```bash
turso db create asms2
turso db show asms2 --url          # libsql://asms2-xxx.turso.io
turso db tokens create asms2       # DATABASE_AUTH_TOKEN
```

迁移在本地执行，**别**放进 Vercel 的构建命令：每次构建都会连库，构建失败会连带部署失败。

```bash
export DATABASE_URL='libsql://asms2-xxx.turso.io'
export DATABASE_AUTH_TOKEN='...'
bun run db:migrate
```

有迁移的版本，先跑迁移再部署；表结构只做加法，旧版本函数仍能工作。

## 3. 导入项目

1. Vercel → **New Project** → 导入仓库。
2. **Framework Preset** 选 `Other`。别让 Vercel 套用别的适配器；如果只能选 TanStack Start，确认构建命令和输出目录没有被改写。
3. **Build Command** 填 `NITRO_PRESET=vercel bun run build`，`Install Command` 保持 `bun install`（仓库里有 `bun.lock`），**Output Directory** 留空，让 Nitro 生成 `.vercel/output`。
4. 在 **Environment Variables** 里填下表的变量，先只勾 Production，预览环境单独处理。
5. 部署。

| 变量                    | 值                                                             |
| ----------------------- | -------------------------------------------------------------- |
| `DATABASE_URL`          | `libsql://asms2-xxx.turso.io`                                  |
| `DATABASE_AUTH_TOKEN`   | Turso token                                                    |
| `BETTER_AUTH_SECRET`    | `openssl rand -base64 32`                                      |
| `BETTER_AUTH_URL`       | `https://mail.example.com`,必须与正式域名一致                  |
| `TRUSTED_PROXIES`       | 平台回源网段；缺失会让限流退化成全站共享桶（见 deployment.md） |
| `SECRET_ENCRYPTION_KEY` | `openssl rand -base64 32`,32 字节 base64                       |
| `CRON_SECRET`           | `openssl rand -hex 16`                                         |
| `BOOTSTRAP_ADMIN_EMAIL` | 首个管理员邮箱,提权后可删掉该变量                              |

`BETTER_AUTH_URL` 在函数运行时读取，但登录、OAuth 回调、Passkey 都依赖它，**必须在第一次打开页面前就配好**。预览部署的域名每次都不同，直接共用 Production 的 `BETTER_AUTH_URL` 会导致登录后立刻掉线；要测预览环境，给它单独建一个 Turso 库（或用 Turso 的分支库），并把这个环境的 `BETTER_AUTH_URL` 指到固定的预览域名。

函数区域建议选离 Turso 主库近的，比如 `hkg1` 或 `sin1`。跨洋访问会让每次 SSR 多出几百毫秒。

**实时事件（SSE）在 Vercel 上默认关闭**：代码检测到 `process.env.VERCEL` 时，`SSE_ENABLED` 未设置即视为关闭。公共站点配置会下发 `sseEnabled: false`，浏览器面板不会请求 `GET /api/events`，而是走兜底轮询（列表约 20s±15% 抖动、邮箱列表 60s）。**不要设置 `SSE_ENABLED=1` 或在报错时调高 `maxDuration`**：SSE 流不会自己结束，会顶满 300s 触发 `Vercel Runtime Timeout Error` 并立即重连。直接访问 `/api/events` 在关闭时返回 503 `{ "ok": false, "error": "SSE 已关闭" }`（在会话鉴权前返回，不查数据库）。

## 4. 定时任务

Vercel 的 Cron Jobs 只发 **GET**，而 `/api/cron/sweep` 只接受 POST（GET 返回 405），所以不能直接把 Vercel Cron 指过去。

最省事的是外部调度器。GitHub Actions 最短 5 分钟，高峰期还可能延迟；清理本身是幂等的，别名邮箱的过期判断在读取侧也是惰性的，晚几分钟不影响正确性：

```yaml
name: sweep

on:
  schedule:
    - cron: '*/5 * * * *'

jobs:
  sweep:
    runs-on: ubuntu-latest
    steps:
      - run: >
          curl -fsS -X POST
          -H "Authorization: Bearer ${{ secrets.CRON_SECRET }}"
          https://mail.example.com/api/cron/sweep
```

要每分钟一次，就用 cron-job.org、Better Stack 之类的调度服务，或者在别的机器上放一条 cron。

如果以后给 `sweep` 加了 GET 分支，可以直接写 `vercel.json`：

```json
{
  "crons": [{ "path": "/api/cron/sweep", "schedule": "* * * * *" }]
}
```

Vercel 会自动带上 `Authorization: Bearer $CRON_SECRET`，不用自己拼头。注意 Hobby 计划的 Cron 只能按天，每分钟需要 Pro。

## 5. 附件与请求体上限

- 业务上限：一封信附件合计 10MB（`src/server/mail/send.ts`），JSON 里 base64 后约 13.4MB。
- Vercel 默认请求体 4.5MB，超过返回 `413 FUNCTION_PAYLOAD_TOO_LARGE`。
- Vercel 有 20MiB 的公有 beta：开启 Fluid Compute、把函数内存设为 4GB（Performance），再设置 `VERCEL_SUPPORT_LARGE_REQUEST_BODY=1`。13.4MB 能塞进去，但这是 beta，不建议当成长期方案。
- 不开启大请求体时，把单封附件控制在 3MB 以内；或者接受「Vercel 上不能发附件」，大附件走自托管实例。

入站 Webhook 也受同一个上限约束。多数服务商推的是元数据，正文不会顶到 4.5MB；如果某个服务商把完整 MIME/HTML 塞进回调，大邮件会在平台层被截断，表现就是服务商一直重试而站内没有记录。

## 6. 域名、Webhook 与缓存

- 在 Vercel → Settings → Domains 绑定正式域名并等证书生效；证书没好之前别改 `BETTER_AUTH_URL`。
- 服务商后台的 Webhook 地址填 `https://mail.example.com/api/webhooks/<provider>`。这些路径是 POST 直通，不要加 Vercel Rewrite、Edge Middleware 或 WAF 拦截。
- `vite.config.ts` 的 `routeRules` 已经给 `/`、`/mail/**`、`/admin/**`、`/settings/**`、认证页和 `/api/**` 下发 `Cache-Control: private, no-store`。别再在 Vercel 上给这些路径加 CDN 缓存规则，否则可能把别人的邮箱会话缓存给下一个人。
- 页面 CSP 是每次 SSR 生成 nonce 的（`src/server/security/csp.ts`）。不要开启任何会改写 HTML 的优化（边缘注入、HTML 压缩），否则 nonce 和脚本对不上，整站白屏。

## 7. 上线后验证

- [ ] 打开 `/login`，确认是 SSR 渲染的完整页面，不是 500
- [ ] 用 `BOOTSTRAP_ADMIN_EMAIL` 注册并确认已提权，之后删掉该环境变量
- [ ] 在后台添加服务商、域名验证通过、Webhook 收到过事件
- [ ] 完成一次真实收件 + 发件闭环
- [ ] 手动执行一次 `curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://mail.example.com/api/cron/sweep`，返回 `{ ok: true }`
- [ ] 管理员注册 `admin@` 主邮箱，保留前缀的来信能转投
- [ ] 浏览器控制台没有 CSP 报错，Passkey 可用（必须是 https 且与 `BETTER_AUTH_URL` 完全一致）

## 8. 常见问题

| 现象                           | 排查                                                                                                      |
| ------------------------------ | --------------------------------------------------------------------------------------------------------- |
| 发信 413                       | 附件过大,见第 5 节                                                                                        |
| 登录后立刻掉线                 | `BETTER_AUTH_URL` 与当前访问域名不一致,预览环境最常见                                                     |
| 启动报 `SECRET_ENCRYPTION_KEY` | 环境变量没配到当前环境(Production / Preview 是分开的)                                                     |
| 收不到邮件                     | Webhook 地址、服务商签名、后台 Webhook 日志;最后看 `unrouted_message`                                     |
| 首次请求很慢                   | 函数冷启动 + Turso 跨区;调整函数区域                                                                      |
| 数据看起来是空的               | `DATABASE_URL` 还指向 `file:`,没有换成 Turso                                                              |
| `/api/events` 300s 超时        | SSE 长连接顶满 `maxDuration`；Vercel 默认已关闭 SSE，确认没有误设 `SSE_ENABLED=1`，不要调高 `maxDuration` |
| `/api/events` 持续 503         | 只在旧版前端（没拿到 `sseEnabled=false` 的旧页面）会出现，刷新页面即停止；新代码关闭时不会发请求          |

更完整的排障入口见 [deployment.md](../deployment.md) 的「观测与排障」。

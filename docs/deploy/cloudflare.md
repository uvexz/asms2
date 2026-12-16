# Cloudflare Workers 部署

Nitro 预设 `cloudflare_module`，跑在 Workers 的 workerd 运行时上。Cloudflare Pages 也能用（preset `cloudflare_pages`），但官方现在推荐 Workers，本文以 Workers 为主，Pages 的差异放在最后一节。官方参考：[Nitro × Cloudflare](https://nitro.build/deploy/providers/cloudflare)。

## 1. 先接受这几条前提

| 限制                         | 影响                                                                                               |
| ---------------------------- | -------------------------------------------------------------------------------------------------- |
| 没有持久磁盘                 | `DATABASE_URL` 必须是 Turso;`file:` 库在 Workers 的虚拟文件系统里每个请求都是空的                  |
| 免费版 CPU 10ms / 请求       | Better Auth 的密码哈希和 `/api/cron/sweep` 很可能超时;正式用建议付费计划(默认 30s,可调)            |
| 子请求次数有限               | Turso 的每一次 HTTP 查询都算一次子请求,免费版 50 次/请求;sweep 这种批量任务容易先撞这里            |
| Cron Trigger 不会自动打 HTTP | 控制台的 Cron 只触发 Worker 的 `scheduled` 导出,不会请求 `/api/cron/sweep`;要么外部调度,要么补代码 |

好消息：构建产物里 `@libsql/client` 会按 `workerd` 条件自动选 `web` 客户端（通过 HTTPS 连 Turso），`node:crypto` 的 AES-GCM/HMAC 和 `node:fs` 都由 `nodejs_compat` 提供。当前构建的 gzip 后服务端代码约 1.6MB，在 Worker 体积限制内。

## 2. 兼容日期不能调早

`src/db/client.ts` 在模块顶层读 `process.env.DATABASE_URL` 并创建 libSQL 客户端。Workers 从兼容日期 **2025-04-01** 起才会用绑定自动填充 `process.env`；生成的 `wrangler.json` 用的是构建当天日期，没问题。但如果你在根目录的 `wrangler.jsonc` 里手写 `compatibility_date` 并调早，模块加载时 `DATABASE_URL` 会是 `undefined`，客户端退回 `file:`，而 workerd 选中的是 Web 客户端，`createClient` 会在模块初始化时直接抛错，Worker 根本起不来。

同理，`node:fs` 要求兼容日期 ≥ **2025-09-01**。保持 Nitro 生成的日期，或至少用当前日期，不要为了「稳定」锁一个旧日期。

## 3. 准备 Turso

```bash
turso db create asms2
turso db show asms2 --url
turso db tokens create asms2
```

迁移在本地执行：

```bash
export DATABASE_URL='libsql://asms2-xxx.turso.io'
export DATABASE_AUTH_TOKEN='...'
bun run db:migrate
```

Turso 的主库区域尽量和 Workers 的入口区域一致（比如都在香港/新加坡），否则每次 SSR 的每个查询都要跨洋。

## 4. 固定 Worker 名称

Nitro 会自动生成一个名字（类似 `uvexz-asms2`）。想固定的话，在项目根放一个只写名字的 `wrangler.jsonc`，Nitro 会把它合并进 `.output/server/wrangler.json`：

```jsonc
{
  "name": "asms2",
}
```

不要在这里写 `main`、`assets`、`compatibility_flags`：这几项由 Nitro 生成，覆盖会被忽略并打印警告。

## 5. 构建与部署

```bash
NITRO_PRESET=cloudflare_module bun run build
bunx wrangler login
bunx wrangler deploy
```

构建会生成：

- `.output/server/index.mjs` — Worker 入口
- `.output/server/wrangler.json` — `main`、`ASSETS` 绑定、`nodejs_compat`、兼容日期
- `.output/public/` — 静态资源，经 `ASSETS` 绑定返回
- `.wrangler/deploy/config.json` — 让根目录的 `wrangler deploy` 找到上面那份配置

部署前先把变量配好。敏感值用 secret，不敏感的用 `vars`：

```bash
bunx wrangler secret put DATABASE_URL
bunx wrangler secret put DATABASE_AUTH_TOKEN
bunx wrangler secret put BETTER_AUTH_SECRET
bunx wrangler secret put SECRET_ENCRYPTION_KEY
bunx wrangler secret put CRON_SECRET
```

也可以在控制台 Workers → Settings → Variables and Secrets 里加。`BETTER_AUTH_URL`、`BOOTSTRAP_ADMIN_EMAIL` 不是密钥，可以写进根目录 `wrangler.jsonc` 的 `vars`，也可以一起放 secret。

注意首次部署的顺序：Worker 不存在时 `wrangler secret put` 会失败。先 `wrangler deploy` 把 Worker 建出来，再补 secret；secret 写完立即生效，不用重新部署。

| 变量                    | 值                                                             |
| ----------------------- | -------------------------------------------------------------- |
| `DATABASE_URL`          | `libsql://asms2-xxx.turso.io`                                  |
| `DATABASE_AUTH_TOKEN`   | Turso token                                                    |
| `BETTER_AUTH_SECRET`    | `openssl rand -base64 32`                                      |
| `BETTER_AUTH_URL`       | `https://mail.example.com`,与正式域名完全一致                  |
| `TRUSTED_PROXIES`       | 平台回源网段；缺失会让限流退化成全站共享桶（见 deployment.md） |
| `SECRET_ENCRYPTION_KEY` | `openssl rand -base64 32`                                      |
| `CRON_SECRET`           | `openssl rand -hex 16`                                         |
| `BOOTSTRAP_ADMIN_EMAIL` | 首个管理员邮箱                                                 |

## 6. 绑定域名

Workers → 你的 Worker → Settings → Domains & Routes → Add custom domain。域名托管在 Cloudflare 时一条 CNAME 就够，证书自动签发。

- `BETTER_AUTH_URL` 必须和最终域名一致，包括协议和端口；Passkey 还要求它是 https 正式域名。
- 不要在域名前再加一层会改写 HTML 的 Cloudflare 功能（HTML 压缩、边缘注入）。页面 CSP 的 nonce 是每次 SSR 生成的，改写后脚本全部失效。
- 默认的 Cloudflare 缓存不会缓存 HTML；`/api/**` 已经是 `no-store`。不要给这些路径开 Cache Everything。

## 7. 定时任务

控制台给 Worker 加 Cron Trigger，只会调用 Worker 的 `scheduled` 导出；本项目没有这个导出，Nitro 的 `scheduledTasks` 也没有配置，所以它不会去跑 `/api/cron/sweep`。

两种做法：

1. **外部调度（推荐）**：GitHub Actions、cron-job.org 或一台常驻机器，定期 `POST https://mail.example.com/api/cron/sweep`，带 `Authorization: Bearer $CRON_SECRET`。
2. **补一个 scheduled 处理**：在 `server.ts` 里导出 `scheduled` 直接调用 `sweep()`，再在 `wrangler.jsonc` 配 `triggers.crons`。这需要改代码，还要重新评估 CPU 与子请求预算。

即使调度成功，也要确认 sweep 能在 Worker 的 CPU/子请求限制内完成。如果一次 sweep 要跑几百条 SQL，它更适合放到常驻 Node 实例上跑（给 sweep 加一个 CLI 入口，直接连 Turso），而不是塞进 Worker。

## 8. 本地预览

```bash
NITRO_PRESET=cloudflare_module bun run build
bunx wrangler dev -c .output/server/wrangler.json
```

本地预览的变量放 `.dev.vars`（与 `.env.local` 内容一致即可），这个文件已被 `.gitignore` 忽略，不要提交。`wrangler dev` 用 Miniflare 模拟 workerd，行为接近线上，但仍建议上线后跑一遍真实收件 + 发件。

## 9. 日志与排障

- 实时日志：`bunx wrangler tail asms2`（按第 4 节固定过 Worker 名字）
- 请求日志仍是 JSON 一行（`type=request`、`reqId`、`status`、`durationMs`），和自托管一致。
- Worker 的异常会以 500 返回；先看 tail 里的堆栈，再看后台「日志 → Webhook」。
- Turso 连不上时，先确认 `DATABASE_URL` 是 `libsql://`（不是 `file:`），再看 token 是否过期。
- 登录后掉线、Passkey 不可用，九成是 `BETTER_AUTH_URL` 和访问域名不一致。

## 10. 上线检查清单

- [ ] Worker 的兼容日期 ≥ 2025-09-01，且没有手工调早
- [ ] 必需环境变量已写入，`SECRET_ENCRYPTION_KEY` 已备份
- [ ] 自定义域名生效，`BETTER_AUTH_URL` 与之一致
- [ ] `/login` 能 SSR 打开，浏览器无 CSP 报错
- [ ] 服务商 Webhook 地址指向正式域名并收到过事件
- [ ] 真实收发闭环完成
- [ ] 外部 cron 每分钟或每 5 分钟命中，日志里有成功的 sweep
- [ ] 管理员注册 `admin@`，保留前缀来信可转投
- [ ] 已关闭演示数据（`scripts/seed-demo.ts` 不得在生产执行）

## 11. 改用 Cloudflare Pages

只有需要 Pages 专属能力时才选它；请求体、CPU、运行时限制与 Workers 基本一致，但 Pages 没有 Cron Trigger。

```bash
NITRO_PRESET=cloudflare_pages bun run build
bunx wrangler pages deploy dist --project-name asms2
```

产物在 `dist/`（其中 `_worker.js` 是函数，静态资源在根目录）。变量在 Pages 项目的 Settings → Environment variables 里配，本地预览用 `bunx wrangler pages dev dist`。同样需要 Turso、外部 cron，以及正确的 `BETTER_AUTH_URL`。

更完整的通用排障见 [deployment.md](../deployment.md) 的「观测与排障」。

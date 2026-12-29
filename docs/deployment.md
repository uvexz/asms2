# 部署与运维

## 1. 环境变量

本地写到 `.env.local`，生产写到部署平台的环境变量里。`.env.local` 已被 `.gitignore` 忽略；模板看根目录的 [`.env.example`](../.env.example)。

| 变量                    | 必填     | 说明                                                                                |
| ----------------------- | -------- | ----------------------------------------------------------------------------------- |
| `DATABASE_URL`          | ✅       | 本地 `file:./data/asms2.db`；远程 `libsql://<db>-<org>.turso.io`                    |
| `DATABASE_AUTH_TOKEN`   | 远程必填 | Turso token                                                                         |
| `BETTER_AUTH_SECRET`    | ✅       | ≥32 字节随机串                                                                      |
| `BETTER_AUTH_URL`       | ✅       | 对外地址，如 `https://mail.example.com`；影响 OAuth 回调                            |
| `SECRET_ENCRYPTION_KEY` | ✅       | **32 字节 base64**；丢失后所有服务商/OAuth/Webhook 密钥需重录                       |
| `CRON_SECRET`           | ✅       | `/api/cron/sweep` 的 Bearer Token（≥16 字符）                                       |
| `TRUSTED_PROXIES`       | 反代必填 | 可信反代/CDN 回源网段；缺失会退化成全站共享限流桶                                   |
| `CLIENT_IP_HEADERS`     | 可选     | 客户端 IP 请求头，默认 `x-forwarded-for`                                            |
| `WEBHOOK_RATE_LIMIT`    | 可选     | 单 IP Webhook 每分钟上限，默认 600                                                  |
| `CSP_MODE`              | 可选     | `enforce`（默认）/ `report-only` / `off`                                            |
| `POW_MAX_NUMBER`        | 可选     | 工作量证明难度上限，默认 100000                                                     |
| `SSE_ENABLED`           | 可选     | 自托管默认开、Vercel 默认关；`0` 强制关，`1` 强制开；关闭时前端不请求 `/api/events` |
| `BOOTSTRAP_ADMIN_EMAIL` | 建议     | 首个管理员邮箱，仅在站内无管理员时自动提权                                          |

```bash
openssl rand -base64 32   # BETTER_AUTH_SECRET
openssl rand -base64 32   # SECRET_ENCRYPTION_KEY（必须 32 字节）
openssl rand -hex 16      # CRON_SECRET
```

> 生产环境别把密钥写进镜像或仓库；`SECRET_ENCRYPTION_KEY` 最好交给密钥管理，一旦变更，历史密文就解不开了。

## 2. 构建与运行

```bash
bun install
bun run db:migrate          # 首次 / 每次发布有迁移时
bun run build
node .output/server/index.mjs
```

- 默认产物是一个自包含的 Node 服务（Nitro `node-server`），监听 3000 端口。
- Node 要求 `>=22.12.0`（`@tanstack/react-start` 和 Vite 8 的要求），仓库里已有 `.nvmrc` / `.node-version`。`better-sqlite3` 早就移掉了，不用编译原生模块，libSQL 自带绑定。
- 健康检查别只探端口，直接请求 `/login` 更有意义，它要过 SSR 和数据库。
- **上线后第一件事：让管理员注册 `admin@<域名>` 主邮箱**。`postmaster`、`abuse`、`noreply` 这些保留前缀的来信会统一转投到它，功能和职能邮件都靠它接；不建的话，这些信就按 unrouted 处理了。

### 部署到托管平台(Serverless / Edge)

默认产物是 `node-server`，按上面的方式跑在常驻进程里。要放到托管平台，用 `NITRO_PRESET` 切换 Nitro 预设，业务代码不用改：

```bash
NITRO_PRESET=vercel bun run build
NITRO_PRESET=cloudflare_module bun run build
NITRO_PRESET=aws_amplify bun run build
NITRO_PRESET=edgeone_pages bun run build
```

同一份代码要同时部署到多个平台，优先用环境变量；只服务一个平台时，也可以把 `preset` 写进 `vite.config.ts` 的 `nitro()` 配置。

| 平台               | 预设                | 运行环境                         | 请求体上限        | 教程                                           |
| ------------------ | ------------------- | -------------------------------- | ----------------- | ---------------------------------------------- |
| Vercel             | `vercel`            | Node.js 函数                     | 4.5MB(可升 20MiB) | [deploy/vercel.md](./deploy/vercel.md)         |
| Cloudflare Workers | `cloudflare_module` | workerd + `nodejs_compat`        | 100MB             | [deploy/cloudflare.md](./deploy/cloudflare.md) |
| AWS Amplify        | `aws_amplify`       | Node.js 20(Lambda / SSR Compute) | 6MB               | [deploy/amplify.md](./deploy/amplify.md)       |
| EdgeOne Pages      | `edgeone_pages`     | Node.js 20 云函数                | 6MB               | [deploy/edgeone.md](./deploy/edgeone.md)       |

不管选哪个平台，有几件事和自托管不一样：

1. **数据库必须换成 Turso**。函数和边缘运行时没有持久磁盘，`DATABASE_URL=file:...` 每次冷启动都是空库，所以必须用 `libsql://` + `DATABASE_AUTH_TOKEN`，并在本地执行 `bun run db:migrate`。
2. **cron 要自己找调度源**。平台原生定时器不一定能直接打 `POST /api/cron/sweep`（例如 Vercel Cron 只发 GET，EdgeOne/Amplify 没有 HTTP 定时器），多数情况下得用外部调度器，带 Bearer `CRON_SECRET` 发请求。见各平台教程的定时任务一节。
3. **注意请求体上限**。发信附件合计 10MB，base64 后约 13.4MB：Cloudflare 放得下，Vercel 默认 4.5MB 会被 413，Amplify 和 EdgeOne 的 6MB 上限则要求单封附件控制在 4MB 左右。入站 Webhook 也受同一限制。
4. **后台任务只在响应期间存活**。入站邮件的 Telegram 推送在收件响应后执行：每次请求结束时，Nitro 会把任务挂到运行时的 `waitUntil`（Vercel / Cloudflare 支持），没有 `waitUntil` 的平台则在响应前最多等 4 秒。把实例当常驻进程用时不受影响；在会冻结实例的平台上，别在响应后自己 `void` 长任务。

平台侧的完整步骤、环境变量、Webhook、域名和验证清单都在 [`deploy/`](./deploy/) 下，每个平台一篇。托管平台用不到第 3 节的 Nginx，也用不到第 4 节的系统 cron，分别用平台域名和外部调度替代。

## 3. Nginx 反向代理

```nginx
server {
  listen 443 ssl http2;
  server_name mail.example.com;

  ssl_certificate     /etc/letsencrypt/live/mail.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/mail.example.com/privkey.pem;

  client_max_body_size 45m;   # 发件附件合计 10MB，base64 后约 13.4MB，留出 JSON 余量

  # HSTS 只能由 TLS 终结方下发；确认全站 https 后再加 preload
  add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

  location / {
    proxy_pass         http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header   Host              $host;
    proxy_set_header   X-Real-IP         $remote_addr;
    # 覆盖而不是追加：客户端自带的 X-Forwarded-For 不可信，限流与审计只认这一个 IP
    proxy_set_header   X-Forwarded-For   $remote_addr;
    proxy_set_header   X-Forwarded-Proto $scheme;
    proxy_read_timeout 60s;
  }
}
```

- 必须透传 `X-Forwarded-For/Proto`，不然限流、审计和 OAuth 回调地址都会出错。
- 页面用的是 nonce 版 CSP：每次 SSR 生成随机 nonce，`script-src` 只放行同源文件和带 nonce 的脚本（`src/server/security/csp.ts`）。别在 Nginx / CDN 上缓存或改写 HTML 的 `Content-Security-Policy` 头，否则 nonce 对不上，页面脚本全部失效。
- `CSP_MODE` 可选 `enforce`（默认）/ `report-only` / `off`。上线后页面异常，先切到 `report-only`，再到浏览器控制台看被拦截的资源。
- 其余响应（API、静态资源）由 `src/server/plugins/request-timing.ts` 补上 `frame-ancestors 'none'`、`X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff`、`Referrer-Policy`、`Permissions-Policy`，Nginx 不用重复设置。
- **必须配置 `TRUSTED_PROXIES`**（见 `.env.example`）。Better Auth 在这个变量为空时只接受**单个 IP** 的转发头，遇到 CDN 常见的多值链（`client, cdn-edge`）会放弃解析，限流退化成 `no-trusted-ip|<path>` 的**全站共享桶**。配合本站 `/sign-in/email` 10 次/分钟的规则，一个攻击者就能让全站用户登不进来。配置之后，它会从右往左跳过可信跳数、取第一个不可信地址，顺带解决客户端伪造 IP 的问题。审计日志的 IP 走同一份配置（`src/server/auth/client-ip.ts`），口径与限流一致。
- Nginx 用 `$remote_addr` **覆盖** `X-Forwarded-For`，别用 `$proxy_add_x_forwarded_for` 追加。前面还有 CDN 时，`CLIENT_IP_HEADERS` 改用 CDN 的真实 IP 头（`cf-connecting-ip` / `eo-connecting-ip`），`TRUSTED_PROXIES` 填 CDN 回源网段，并配合 `set_real_ip_from` 只信任 CDN 回源地址。
- 启动后检查日志：**不得出现** `Rate limiting could not determine a client IP and is falling back to a single shared per-path bucket`。出现就说明 IP 解析失败了，限流已经退化成全站共享桶。
- 注册、密码登录、找回密码、重发验证邮件，都需要浏览器先完成工作量证明（站点设置里可关闭）。它依赖 `crypto.subtle`，所以站点必须走 HTTPS（localhost 除外）。
- 前面还有 CDN 时，确认 Webhook 路径没被缓存或拦截：`/api/webhooks/*` 和 `/api/telegram/webhook` 应为 POST 直通。
- 构建会在 `public/assets` 下生成 gzip/brotli 预压缩文件，Nitro 按 `Accept-Encoding` 直接返回。要压缩 SSR HTML，可以在 Nginx 里另外开 `gzip on; gzip_types text/html text/css application/javascript application/json;`。
- `nitro` 固定在 `3.0.260610-beta`（beta 版本，不在稳定通道）。升级前必须回归下面三条链路，任何一条失败都回滚：
  1. **Webhook**：Serverless 平台的 `waitUntil` 注入（`src/routes/api/webhooks/$provider/$endpointId.ts` 的 `backgroundRunner`）。升级后如果 `request.waitUntil` 的形态变了，入站 Telegram 推送会在响应结束后被丢弃；
  2. **CSP**：nonce 响应头还能不能通过 `setResponseHeader` 正确合并进最终响应（升级后用 `curl -I /` 确认 `content-security-policy` 里带 `nonce-`）；
  3. **routeRules**：`/api/**` 与页面路径的 `Cache-Control: private, no-store` 是否仍然生效。
- 响应头分工：nonce 版 CSP 由 `src/server/security/csp.ts` 下发（`getRouter()` 对每个请求调用，实测连 JSON API 都带 nonce）；`X-Frame-Options`、`X-Content-Type-Options`、`Referrer-Policy: no-referrer`、`Permissions-Policy`、`Cross-Origin-Opener-Policy: same-origin`、`Cross-Origin-Resource-Policy: same-origin` 由 `src/server/plugins/request-timing.ts` 补上，CSP_MODE=off / 开发态时的 CSP 兜底也在那里。Nginx 不用重复设置。

## 4. 定时任务

```cron
* * * * * curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://mail.example.com/api/cron/sweep >/dev/null
```

`sweep` 负责这些事：别名邮箱到期落库；grace 后清空邮件；已删除邮箱在保留期和冷却期结束后的邮件/墓碑清理；回收站过期清理；墓碑与 Webhook 事件回收；Telegram update 去重记录与过期绑定码回收；发信请求的退款对账、7 天幂等窗口清理、90 天 uncertain 归档和 365 天审计日志清理。

- 未配置 `CRON_SECRET` 时接口返回 401。
- 多实例部署时只需要**一个**调度源；`sweep` 带 60 秒 `app_meta` 租约，多个实例同时触发时只有一个执行，其余返回 `{"ok":true,"skipped":"already_running"}`。
- cron 停摆不会让失效邮箱复活：读取侧有惰性过期判定，只是清理会延后。
- 运行状态可查 `GET /api/health`：返回数据库可用性、进程 uptime、上次 sweep 的开始/成功时间与最近一次统计；数据库不可用时返回 503。

### 4.1 实时事件（SSE）

面板在 SSE 开启时通过 `GET /api/events` 接收事件；SSE 关闭时前端从公共站点配置的 `sseEnabled=false` 得知，**完全不创建 `EventSource`**，不会周期性打 `/api/events`。SSE 连上后，列表/邮箱轮询降为 60s/120s；SSE 关闭或断线后，列表回到约 20s（±15% 随机抖动）、邮箱列表保持自身 60s 定时器，SSE 重连会带 `Last-Event-ID`。列表定时轮询只刷邮件首页，不再顺带失效并重取侧栏无限分页。

- **自托管单实例**：默认开启，无需额外配置。
- **Nginx**：给 `/api/events` 单独关闭缓冲，否则事件会被攒住：

  ```nginx
  location = /api/events {
      proxy_pass http://127.0.0.1:3000;
      proxy_http_version 1.1;
      proxy_set_header Connection '';
      proxy_buffering off;
      proxy_cache off;
      gzip off;
      proxy_read_timeout 3600s;
  }
  ```

- **Vercel**：默认自动关闭（检测运行时 `VERCEL` 环境变量），无需手工配置 `SSE_ENABLED=0`。若显式设 `SSE_ENABLED=1` 强制开启，无限 SSE 会顶满函数 `maxDuration`（如 300s）报 `Vercel Runtime Timeout Error`，且客户端因 `onopen` 重置退避计数会在 1–1.5s 后立刻重连，形成持续的 300s 占用；**不要通过调高 `maxDuration` 解决**。
- **Amplify / EdgeOne / Cloudflare Workers**：函数有执行时长或连接限制，请设置 `SSE_ENABLED=0`（Cloudflare 实测确认可稳定流式传输后再考虑开启）。关闭后前端走兜底轮询，不再请求 `/api/events`。
- **多实例**：进程内事件只到达处理该请求的实例，其他实例上的客户端最多晚 1–2 分钟（轮询兜底）；需要严格实时请再加 `user_event` outbox。

## 5. 备份与回滚

**本地 SQLite**

```bash
sqlite3 data/asms2.db ".backup data/backup-$(date +%F).db"
```

**Turso**

```bash
turso db dump <db-name> > backup-$(date +%F).sql
```

- 迁移前必须备份；发布保留上一版镜像。
- 表结构只做加法：新列可空或有默认值，旧代码仍可运行。
- 回滚 = 切回上一版镜像 + 必要时恢复备份；不要依赖“向下迁移”。
- 密钥轮换（`SECRET_ENCRYPTION_KEY`）需要先解密再重加密，不能直接替换。
- 从 0011 及更早版本升级：执行 `db:migrate`（0012 新增 `message.trashed_at`，存量回收站邮件从迁移时刻重新计算保留期），然后执行一次 `bunx tsx scripts/purge-orphans.ts`，清掉旧版 sweep 残留的孤儿正文与附件行。

## 6. 观测与排障

- 每个非静态请求输出一行 JSON：`type=request`、`reqId`、`method`、`path`、`status`、`durationMs`；4xx 用 `console.warn`，5xx 用 `console.error`。
- 成功请求只在耗时 ≥1s 时记录，避免 20s/60s 轮询随打开的标签线性放大日志量；慢请求阈值定义在 `src/server/plugins/request-timing.ts`。
- 响应头会返回 `x-request-id`（客户端传入合法值时会复用）；`/assets/**`、Vite 模块请求及常见静态文件扩展名不记录，减少日志噪音。
- 重点指标：收件入库延迟、Webhook 失败率、发件成功率、配额拒绝次数、别名邮箱存量。
- `webhook_event` 表即死信队列：管理后台「系统日志 → Webhook」可按状态筛选，查看发件/收件/主题、业务处理结果（`outcome`）、尝试次数、耗时、错误信息与脱敏诊断快照（点击单行打开详情抽屉）；当前没有一键重放入口，需要让服务商重投或按服务商文档人工处理。
- `unrouted_message` 记录“收下了但没投递”的邮件，排查地址拼写/过期问题。

常见问题：

| 现象             | 排查顺序                                                                                                                               |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| 收不到邮件       | 域名是否 verified → `dig MX` 有没有指向服务商给的地址（优先级 10）→ 服务商侧 Webhook 是否触发 → 后台 Webhook 日志 → 是不是写进墓碑表了 |
| 发件 403         | `from` 域名和已验证域名是否完全一致；是不是还在用沙箱地址（Resend 的 `resend.dev`）                                                    |
| 发件 502         | 服务商 Key 是否还有效；后台服务商状态；服务商控制台里的发信日志                                                                        |
| 登录后立刻掉线   | `BETTER_AUTH_URL` 与访问域名是否一致；Cookie 是否被代理丢弃                                                                            |
| 第三方登录报错   | 回调地址是否为 `{BETTER_AUTH_URL}/api/auth/callback/{provider}`；保存后是否等足 30–60s                                                 |
| Passkey 无法使用 | `BETTER_AUTH_URL` 必须是 `https://` 正式域名（本机 localhost 除外），且与浏览器访问地址完全一致                                        |

### 缓存与多实例

- 站点配置（10s）、公开登录方式（60s）、Telegram Bot 配置（10s）、Auth 实例（30s 版本检查）都是**进程内缓存**，多实例 / Serverless 下不共享；写操作只失效当前进程，其它实例最多滞后一个 TTL。
- `/`、`/mail`、`/admin`、`/settings/**`、认证页及 `/api/**` 的响应由 `vite.config.ts` 的 `routeRules` 显式返回 `Cache-Control: private, no-store`，可直接放在 CDN 后面而不担心串号或误缓存私有数据。
- `/assets/**` 是带 hash 的构建产物，`vite.config.ts` 的 `routeRules` 已下发 `Cache-Control: public, max-age=31536000, immutable`；网站图标（`/favicon*`、`/android-chrome*`、`/apple-touch-icon.png`）为 `public, max-age=86400`。
- server fn 默认不带缓存头，保持私有数据不被中间层缓存；`/site.webmanifest` 为 `max-age=300`。
- `/mail` 的首屏数据在路由 loader 里预取并随 SSR 脱水；排查“首屏只有骨架”时先确认服务端没有在 loader 阶段抛错（错误会走路由错误边界）。

## 7. 上线检查清单

- [ ] 环境变量齐全，`SECRET_ENCRYPTION_KEY` 已备份到密钥管理
- [ ] **`TRUSTED_PROXIES` 已按实际反代/CDN 回源网段配置；启动日志中没有 `falling back to a single shared per-path bucket` 警告**
- [ ] 管理员账号已用 `BOOTSTRAP_ADMIN_EMAIL` 注册、完成邮箱验证并提权成功；提权完成后可清空该变量
- [ ] Nginx 已下发 HSTS
- [ ] 生产构建下打开登录页、写信、查看一封 HTML 邮件，浏览器控制台无 CSP 报错
- [ ] 已执行 `db:migrate`，并验证 `/login` 可打开
- [ ] 已加服务商 Key、域名验证通过、Webhook 收到过事件
- [ ] 管理员已注册 `admin@` 邮箱，保留前缀（`postmaster`、`abuse`、`noreply` 等）来信可正常转投
- [ ] `CRON_SECRET` 已配置，cron 每分钟命中且日志正常
- [ ] 已用真实地址完成一次“收件 + 发件”闭环
- [ ] 已关闭演示数据（`scripts/seed-demo.ts` 不得在生产执行）
- [ ] 备份任务与磁盘空间已确认

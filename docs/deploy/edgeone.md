# EdgeOne Pages 部署

Nitro 预设 `edgeone_pages`，SSR 产物在 `.edgeone/`，由 EdgeOne Pages 的 Node.js 云函数（`cloud-functions/ssr-node`，Node 20 运行时）执行。官方参考：[Nitro × EdgeOne Pages](https://nitro.build/deploy/providers/edgeone)。

## 1. 先接受这四条前提

| 限制                       | 影响                                                                        |
| -------------------------- | --------------------------------------------------------------------------- |
| 没有持久磁盘               | `DATABASE_URL` 必须是 Turso;`file:` 在云函数里不会跨请求保留                |
| **请求/响应体上限 6MB**    | 发信附件合计 10MB(base64 后约 13.4MB)一定超限;单封附件实际别超过 4MB 左右   |
| 没有内置 cron              | `/api/cron/sweep` 要外部调度器触发                                          |
| 环境变量改动只对新部署生效 | 改完变量必须重新部署;`NITRO_PRESET` 必须在**构建时**就存在,否则产物目录不对 |

如果你的自定义域名走中国大陆加速，域名需要 ICP 备案；海外区域不需要。备案没下来之前先用平台分配的域名验证功能。

Nitro 的 `edgeone_pages` 预设用的是 **Node.js 云函数**（`cloud-functions/ssr-node`），不是 V8 Edge Function，所以下面说的 6MB 限额是云函数的；V8 Edge Function 的 1MB 请求体限制不适用于本项目。

## 2. 准备 Turso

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

## 3. 控制台部署

1. 打开 [EdgeOne Pages 控制台](https://console.tencentcloud.com/edgeone/pages)，**创建项目**。
2. 部署方式选 **导入 Git 仓库**，支持 GitHub、GitLab、Gitee、CNB。
3. 选择仓库和分支（生产用 `main`）。
4. 构建配置:

   | 项       | 值                                         |
   | -------- | ------------------------------------------ |
   | 框架预设 | `Other`                                    |
   | 根目录   | `./`                                       |
   | 安装命令 | `bun install --frozen-lockfile`            |
   | 构建命令 | `NITRO_PRESET=edgeone_pages bun run build` |
   | 输出目录 | `.edgeone`                                 |

5. **Node.js 版本**选 `22.17.1` 或 `24.5.0`。列表里的 `20.18.0`、`22.11.0` 低于 Vite 要求的 20.19 / 22.12，构建会直接报版本错误。
6. 环境变量至少包含 `NITRO_PRESET=edgeone_pages` 和下面这些:

   | 变量                    | 值                                            |
   | ----------------------- | --------------------------------------------- |
   | `DATABASE_URL`          | `libsql://asms2-xxx.turso.io`                 |
   | `DATABASE_AUTH_TOKEN`   | Turso token                                   |
   | `BETTER_AUTH_SECRET`    | `openssl rand -base64 32`                     |
   | `BETTER_AUTH_URL`       | `https://mail.example.com`,与正式域名完全一致 |
   | `TRUSTED_PROXIES`       | 平台回源网段；缺失会让限流退化成全站共享桶    |
   | `SECRET_ENCRYPTION_KEY` | `openssl rand -base64 32`                     |
   | `CRON_SECRET`           | `openssl rand -hex 16`                        |
   | `BOOTSTRAP_ADMIN_EMAIL` | 首个管理员邮箱                                |

7. 点部署。

构建会生成 `.edgeone/cloud-functions/ssr-node/`（函数代码 + `config.json`）和 `.edgeone/assets/`（静态资源，包含 gzip/brotli 预压缩文件）。控制台的输出目录必须指向 `.edgeone`，不要指向 `.edgeone/assets`，否则函数不会被识别。

## 4. 自定义域名

- EdgeOne Pages → 项目 → 域名管理 → 添加自定义域名，按提示配 CNAME。
- 证书和 HTTPS 由平台处理；`BETTER_AUTH_URL` 必须写成最终域名，证书生效后再改。
- 不要开启会压缩或改写 HTML 的页面优化；CSP nonce 每次 SSR 都不同，HTML 被改写会导致脚本加载失败。
- `/api/**` 和页面已经在 `routeRules` 里下发 `private, no-store`，不要额外配页面缓存规则。
- 入站 Webhook 也走同一个 Node 云函数，推送体超过 6MB 会被平台拒绝；大邮件可能进不来。

## 5. 定时任务

EdgeOne Pages 没有可直接配置的 HTTP 定时器。用外部调度：

- GitHub Actions 每 5 分钟：写法见 [Vercel 教程](./vercel.md#4-定时任务)。
- cron-job.org / Better Stack 等外部 cron，每分钟一次。
- 自己的常驻机器。

请求要带 `Authorization: Bearer $CRON_SECRET`，并且用 POST。sweep 会走同一个 Node 云函数，注意函数超时；如果一次清理跑不完，先在控制台日志里确认停在哪一步。

## 6. 用 CLI 部署

装了 [EdgeOne CLI](https://pages.edgeone.ai/document/edgeone-cli) 之后：

```bash
export NITRO_PRESET=edgeone_pages
edgeone pages deploy
```

CLI 会自动构建再上传发布。`NITRO_PRESET` 必须出现在构建环境里；只在 `.env.local` 里写它不会自动带到 CLI 的构建进程，先 `export`。

## 7. 上线后验证

- [ ] 部署日志里能看到 `.edgeone/cloud-functions/ssr-node/handler.js` 和 `.edgeone/assets`
- [ ] 打开 `/login`，页面完整、无 CSP 报错
- [ ] `BETTER_AUTH_URL` 与访问域名一致；Passkey 可用
- [ ] 管理员通过 `BOOTSTRAP_ADMIN_EMAIL` 提权，之后删掉变量并重新部署
- [ ] 服务商、域名、Webhook 配好，收到过事件
- [ ] 真实收件 + 发件闭环完成
- [ ] 外部 cron 命中，控制台函数日志里能看到 sweep 的执行
- [ ] 4MB 以内的附件发信正常；超过 6MB 的请求确认是平台拒绝

## 8. 常见问题

| 现象                    | 排查                                                           |
| ----------------------- | -------------------------------------------------------------- |
| 构建报 Node 版本不满足  | 控制台 Node 版本选了 20.18 / 22.11,改成 22.17.1 或 24.5.0      |
| 部署后 404 / 只有静态页 | `NITRO_PRESET` 没在构建时生效,产物不是 `.edgeone` 的云函数布局 |
| 所有接口 500            | 环境变量缺失或 Turso 连不上;看函数日志                         |
| 发信 413                | 请求体超过 6MB,见第 1 节                                       |
| 改完变量没生效          | EdgeOne 的变量改动只影响新部署,重新部署一次                    |
| 登录后掉线              | `BETTER_AUTH_URL` 与当前域名不一致                             |
| 大陆域名打不开          | 自定义域名是否完成 ICP 备案                                    |

通用排障见 [deployment.md](../deployment.md) 的「观测与排障」。

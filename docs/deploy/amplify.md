# AWS Amplify Hosting 部署

Nitro 预设 `aws_amplify`，SSR 产物在 `.amplify-hosting/`，由 Amplify 的 SSR Compute（Lambda）运行。官方参考：[Nitro × AWS Amplify](https://nitro.build/deploy/providers/aws-amplify)。

## 1. 先接受这四条前提

| 限制                      | 影响                                                                         |
| ------------------------- | ---------------------------------------------------------------------------- |
| 没有持久磁盘              | `DATABASE_URL` 必须是 Turso;`file:` 只是在 `/tmp` 里写一个请求结束就没的空库 |
| **单次 SSR 请求上限 6MB** | 发信附件合计 10MB(base64 后约 13.4MB)一定超限;单封附件实际别超过 4MB 左右    |
| 没有内置 cron             | `/api/cron/sweep` 要外部调度器触发                                           |
| 构建镜像默认不带 Bun      | 仓库用 `bun.lock`,必须在 `amplify.yml` 里先装 Bun,否则安装阶段就失败         |

Amplify 的 SSR 不是所有区域都开放，创建应用时确认当前区域支持 Amplify Hosting SSR。构建产物约 18MB，在 Amplify 的 artifact 限制内。

## 2. 准备 Turso

```bash
turso db create asms2
turso db show asms2 --url
turso db tokens create asms2
```

在本地跑迁移，不要放进构建命令：

```bash
export DATABASE_URL='libsql://asms2-xxx.turso.io'
export DATABASE_AUTH_TOKEN='...'
bun run db:migrate
```

## 3. amplify.yml

Amplify 检测到根目录的 `amplify.yml` 就以它为准，不再猜框架：

```yaml
version: 1
frontend:
  phases:
    preBuild:
      commands:
        - nvm use 22
        - npm install -g bun
        - bun install --frozen-lockfile
    build:
      commands:
        - NITRO_PRESET=aws_amplify bun run build
  artifacts:
    baseDirectory: .amplify-hosting
    files:
      - '**/*'
```

- `nvm use 22` 是为了满足 Vite 对 Node ≥ 22.12（或 ≥ 20.19）的要求；Amplify 默认的 Node 20 镜像可能低于 20.19。
- 构建用 Node 22，运行时默认是 `nodejs20.x`（见生成的 `deploy-manifest.json`）。代码本身不依赖 Node 22 特性，这样组合能跑；想统一成 22，就在 `vite.config.ts` 的 `nitro()` 里加 `awsAmplify: { runtime: 'nodejs22.x' }`，只影响 `aws_amplify` 预设。
- 不要用 `npm install` 代替 `bun install`；仓库只有 `bun.lock`，npm 会重新解析依赖，容易装出和本地不一致的版本。

## 4. 在 Amplify 控制台创建应用

1. Amplify Hosting → **Get started** → Host your web app。
2. 授权并选择仓库、分支（建议只把 `main` 接到生产）。
3. 应用名随意。仓库根目录有 `amplify.yml` 时 Amplify 会优先用它；确认控制台预览的构建配置里能看到 `nvm use 22`、`bun install` 这几行，如果看到的是框架自动检测结果，就手动切到自定义构建配置并填成上面的命令。
4. 在 **Advanced settings → Environment variables** 里填下表。
5. 可选：打开 **Enable SSR logging**，日志进 CloudWatch。
6. Save and deploy。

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

Amplify 的每个分支都有自己的域名（`main.xxxx.amplifyapp.com`）。如果要用自定义域名，先在 **Domain management** 里绑定并等证书，再把 `BETTER_AUTH_URL` 改成自定义域名；在那之前用默认域名测试登录会一直掉线。PR 预览的域名每次变，Better Auth 无法在多个域名上同时工作，预览环境要么不测登录，要么单独建库并单独设 `BETTER_AUTH_URL`。

## 5. 定时任务

Amplify Hosting 没有 cron。用下面任一方式：

- GitHub Actions 每 5 分钟 `POST https://mail.example.com/api/cron/sweep`，带 Bearer `CRON_SECRET`（写法见 [Vercel 教程](./vercel.md#4-定时任务)）。
- EventBridge Scheduler + API Destination：目标填同一个 URL，method 选 POST，连接里加 `Authorization: Bearer <CRON_SECRET>`。
- 一台常驻机器上的 crontab。

sweep 是普通 HTTP 请求，会走同一个 Lambda，注意 Lambda 默认超时。如果一次清理超过函数超时，先看 CloudWatch 日志里停在哪一步，必要时把任务拆小或改到外部 Node 进程直接连 Turso。

## 6. 域名、Webhook 与缓存

- Amplify 前面是 CloudFront。`vite.config.ts` 已经给 HTML 和 `/api/**` 下发 `private, no-store`，CloudFront 会遵守；不要再加 Cache Behavior 或 Function 去缓存这些路径。
- 不要开启会改写 HTML 的边缘函数/压缩；CSP nonce 每次 SSR 都不同，改写后脚本加载失败。
- 服务商 Webhook 填 `https://mail.example.com/api/webhooks/<provider>`，POST 直通，不要套 WAF 规则拦 `POST /api/**`。
- 入站 Webhook 也走同一个 SSR Compute，推送体超过 6MB 会被平台拒绝；如果某个服务商把完整 MIME 塞进回调，大邮件可能进不来。
- 大 HTML 邮件也可能撞 6MB 响应上限；自托管没有这个限制，这是托管平台的取舍。

## 7. 上线后验证

- [ ] Amplify 构建日志里能看到 `bun run build` 和 `.amplify-hosting` 产物
- [ ] `/login` SSR 正常，控制台无 CSP 报错
- [ ] `BETTER_AUTH_URL` 是正式域名（不是 `*.amplifyapp.com`）
- [ ] 管理员通过 `BOOTSTRAP_ADMIN_EMAIL` 提权成功，随后删掉变量
- [ ] 服务商、域名、Webhook 配好，收到过事件
- [ ] 完成一次真实收件 + 发件
- [ ] 外部 cron 命中，CloudWatch 里能看到日志
- [ ] 带 4MB 以内附件的发信测试通过，超过 6MB 的请求确认是被平台拒绝而不是应用报错

## 8. 常见问题

| 现象                       | 排查                                                      |
| -------------------------- | --------------------------------------------------------- |
| 构建在 `preBuild` 失败     | `npm install -g bun` 是否执行;`nvm use 22` 是否可用       |
| 部署成功但所有页面 502/504 | 环境变量缺失或 Turso 连不上;看 CloudWatch 的 SSR 日志     |
| 发信 413                   | 请求体超过 6MB,见第 1 节                                  |
| 登录后立刻掉线             | `BETTER_AUTH_URL` 与访问域名不一致,或用了分支预览域名     |
| Webhook 收不到             | 自定义域名/WAF 是否拦了 POST;服务商后台的重试记录         |
| 冷启动明显                 | Lambda 冷启动 + Turso 跨区;选近的区域,或减少 SSR 首次查询 |

通用排障见 [deployment.md](../deployment.md) 的「观测与排障」。

# 开发指南

## 1. 环境与命令

```bash
bun install
bun run dev            # http://localhost:3000
bunx tsc --noEmit      # 类型检查（提交前必须过）
bun run build          # 构建，同时生成路由树
bun run db:generate    # 生成迁移
bun run db:migrate     # 应用迁移
bun run lint           # eslint
```

`routeTree.gen.ts` 是生成物，不要手改；新增页面只加文件。

## 2. 目录

```
src/
  components/
    base/ application/  # BoardUI 源码组件（CLI 安装，不手改）
    mail/ admin/        # 业务组合件
  styles/               # theme.css（token）、typography.css、globals.css
  utils/                # cx、directional-icon（BoardUI 约定）
  db/client.ts          # libSQL + Drizzle
  db/schema/            # auth / mailbox / provider / settings / ops / level / upgrade
  server/
    auth/               # getAuth 懒加载、requireUser/Admin、API Key 鉴权
    providers/          # MailProvider 接口、resend、unitpost、ahasend、groundmail、mailtrap、plunk、reloop、cloudflare + Worker 代码生成、vps（VPS Go Agent）、验签与事件归一
    mail/               # address / mailbox / message / quota / send / content / ingest / purge（清理共用）
    account/purge.ts    # 账号注销：按依赖顺序删表，不依赖外键级联
    levels.ts           # 等级能力解析（levels-cache.ts 存缓存，level-upgrade.ts 存自动升级与升级码）
    webhooks/process.ts # 验签、去重、分发
    jobs/sweep.ts       # 定时清理 + 等级自动升级
    crypto/secret-box.ts
    fns/                # 面板 server functions
  routes/               # /login /mail /settings* /admin/* /api/*
  lib/                  # 客户端查询与格式化；agent-prompt.ts（buildAgentPrompt，生成给 AI Agent 的英文接入 Prompt）
  i18n/                 # react-i18next 资源（zh-CN / zh-TW / en）、类型与 SSR 语言解析
drizzle/                # 迁移（提交）
agent/                  # 独立 Go 子模块（VPS 自建邮件网关），自带 go.mod，与 Bun 构建互不耦合
scripts/seed-demo.ts    # 仅本地演示
scripts/build-vps-agent.sh # 交叉编译 Go Agent linux/amd64、arm64 静态包到 dist/vps-agent/
```

**别名**：只有 `#/` → `src/`，业务代码与 BoardUI 共用。落盘位置由根目录 `boardui.json` 声明（`components`/`utils`/`styles` 均在 `src/` 下），不要用 `--path` 覆盖。服务端模块不能进客户端 bundle。

## 3. 依赖方向

```
src/routes / src/components → server/fns → server/{mail,webhooks,jobs} → providers / db
```

- adapter 不读数据库、不读 env；运行时配置由 service 解密后传入。
- 业务层不出现 `if (kind === 'resend')`；新增服务商只改 `providers/`。
- 跨端只走 `createServerFn` 或 `/api/*`。

## 4. 面板 server functions

| 文件                  | 主要函数                                                                                                                                                                               |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fns/site.ts`         | `getPublicSiteFn`、`getPublicLoginConfigFn`、`getSessionFn`                                                                                                                            |
| `fns/mail.ts`         | `listMailboxesFn`、`createMailboxFn`、`updateMailboxSenderNameFn`、`removeMailboxFn`、`listDomainsFn`、`listMessagesFn`、`getMessageFn`、`updateMessageFn`、`sendMailFn`、`getQuotaFn` |
| `fns/upgrade-code.ts` | `redeemUpgradeCodeFn`（升级码兑换，`requireVerifiedUser`）                                                                                                                             |
| `fns/account.ts`      | `listSsoAccountsFn`、`unlinkSsoAccountFn`、`deleteAccountFn`（注销：三次确认 + 密码校验 + 最后管理员保护）                                                                             |
| `fns/admin.ts`        | `adminOverviewFn`、站点读写、域名 CRUD/验证、服务商 CRUD、Webhook CRUD、登录配置、用户管理、等级 CRUD、升级码 CRUD、审计/事件/墓碑查询                                                 |

每个函数都是同一个套路：入参用 zod 过一遍，首行 `requireVerifiedUser()`（业务能力）、`requireUser()`（只改账号设置）或 `requireAdmin()`，返回 `attempt()` 包过的 `{ ok, data | error }`。不这么写，前端那套 `unwrap()` 就接不住。

## 5. 常见改动

**加一个面板接口**

1. 在 `src/server/fns/<域>.ts` 写 `createServerFn`，首行 `requireVerifiedUser()` / `requireAdmin()`。
2. 用 `attempt()` 包住业务逻辑，返回 `{ ok, data | error }`。
3. 入参用 zod schema `.validator()`。
4. 客户端用 `unwrap()` 调用。

**加一个页面**

1. `src/routes/…` 新建文件；`/admin` 下的页面由 `admin.tsx` 的守卫覆盖。
2. 会话在 root `beforeLoad` 注入 context，子路由用 `Route.useRouteContext()`。
3. UI 先找 `src/components/` 里的 BoardUI 组件。

**加一个服务商**

1. 实现 `MailProvider`（`send` / `getInbound` / `verifyWebhook`，可选域名方法）。
2. 在 `providers/index.ts` 注册，并声明 `capabilities()`。
3. 未实现的调用抛 `ProviderError('not_implemented')`。

**改数据模型**

动数据模型之前先看 [database.md](./database.md#2-迁移流程)。三件事别忘：不删列、生成的 SQL 必须自己看一遍、要回填就手写进迁移文件。

**改 Agent 邮箱 / AI Agent API 相关代码**

- 数据模型入口：`src/server/mail/mailbox.ts`（`createAgentMailbox` / `MailboxKind`）、`address.ts`（`validateLocalPart` 的 `agent` 分支）、`mailbox-quota.ts`（`kind='agent'` 小时桶，软删不归还）。改条件分支时别写成 `kind === 'temp' ? ... : ...` 二分，否则 `'agent'` 会落进错误分支。
- API Key 作用域：守卫在 `src/server/auth/api-key.ts`（`assertApiKeyMailboxScope` / `assertApiKeyCanCreateMailbox`），`authenticateApiKey` 解析 `metadata.scope`（`'agent'` 或默认 `'full'`）。新增任何接受 API Key 的路由都必须接入这两个守卫，并对列表/聚合查询下推 `kind='agent'` 过滤，不能只靠前端隐藏。
- 发件通道：`sendMail` 的 `input.channel` 默认 `'panel'`；只有 `src/routes/api/v1/send.ts` 传 `channel: 'api'`。不要在面板 server fn 或 Telegram 路径给 Agent 邮箱放开通道。
- Prompt 文案：改 API 契约或错误码时同步改 `src/lib/agent-prompt.ts`（英文 Prompt）和 `docs/api.md`。
- 必跑测试：`bunx vitest run tests/unit/agent-access.test.ts tests/db/agent-mailbox.test.ts tests/db/agent-api-routes.test.ts`，以及全量 `bun run test`（含三语 i18n 一致性检查）。

## 6. 代码约定

- TypeScript strict + `verbatimModuleSyntax`：类型导入一律 `import type`，留着没用的变量会直接报错。
- 服务端查询必须显式带 `userId`，跨资源操作先校验归属。漏一个就算 bug，不算疏忽。
- 时间存秒，ID 用 nanoid，错误统一抛 `AppError`（带 `code` 和 `status`）。
- 日志里不准出现密钥、完整正文、用户 token。

## 7. UI 约定

- 一律优先使用 `src/components/` 下的 BoardUI 组件；缺组件就 `npx boardui@latest add <name>`，不要手写替代品。
- 只用语义 token（`text-text-primary`、`bg-background-primary-default`）与复合排版类（`text-body-medium`），禁止裸色板与任意 hex。
- 类名合并用 `#/utils/cx`；图标从 `@remixicon/react` 传组件引用。
- 完整规则见根目录 [AGENTS.md](../AGENTS.md) 的 BoardUI 块。

## 8. 多语言（i18n）

- 支持 `zh-CN`（默认）、`zh-TW`、`en`。资源在 `src/i18n/locales/<locale>/<namespace>.ts`，由 `src/i18n/resources.ts` 汇总；三种语言的 key 集合与插值变量必须一致（测试会检查）。
- 组件用 `useTranslation('namespace')` 或 `useTranslation(['a', 'b'])`，`t` 的 key 受 `CustomTypeOptions` 类型约束。动态 key 映射表用 `Record<K, TranslationKey<'ns'>>` 标注；传给辅助函数的 `t` 用 `Translate<'ns'>`（见 `src/i18n/types.ts`）。数组型文案用 `ArrayTranslationKey<'ns'>` 配 `returnObjects: true`。不要用 `as never` 绕过类型检查。
- 服务端取请求语言用 `getServerLocale()`（cookie → `Accept-Language` → 默认），系统邮件和 Telegram 用 `getServerT(locale)`。SSR 在 `src/routes/__root.tsx` 注入 `I18nextProvider`，同时设置 `<html lang>`。
- 新增文案时三种语言同时补齐，再跑 `bun run test`（i18n 测试会校验 key 集合、插值变量与服务端语言解析）。

## 9. 质量门

提交前：

- [ ] `bunx tsc --noEmit` 通过
- [ ] `bun run build` 通过
- [ ] 涉及权限/配额/收发的改动，手动跑一次对应链路
- [ ] 没有提交 `.env.local`、`data/*.db`、`.output/`
- [ ] 生产不要执行 `scripts/seed-demo.ts`

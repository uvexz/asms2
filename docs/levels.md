# 用户等级、配额与升级

配额与能力都挂在**等级**上批量管理，不逐个用户手配。等级之上再叠两条升级通道：**停留满 N 天自动升级**和**升级码兑换**。

## 1. 能力解析

所有配额、附件权限、可用域名都从 `resolveUserCapabilities*()` 出，别在业务层自己拼。

| 能力             | 优先级                                                                               | 个人覆盖 |
| ---------------- | ------------------------------------------------------------------------------------ | -------- |
| 主邮箱数         | `user.mailbox_limit` > `level.permanent_mailbox_limit` > 代码内默认值 5              | ✅       |
| 每日发件         | `user.send_limit` > `level.daily_send_limit` > 代码内默认值 5                        | ✅       |
| 别名邮箱每小时   | `level.temp_create_per_hour` > 代码内默认值 20                                       | ❌       |
| Agent 邮箱每小时 | `level.agent_create_per_hour` > 代码内默认值 10                                      | ❌       |
| 主邮箱前缀最短   | `level.permanent_prefix_min`（管理员自由设置，默认 3）                               | ❌       |
| 别名邮箱前缀最短 | `level.temp_prefix_min`（管理员自由设置，默认 8）                                    | ❌       |
| 前缀最长         | 全站固定 32 位（`PREFIX_MAX_LENGTH`），不提供配置入口                                | ❌       |
| 发件权限         | `level.allow_send`（默认允许）                                                       | ❌       |
| 发送附件         | `level.allow_send_attachments`（默认允许）                                           | ❌       |
| 接收附件         | `level.allow_attachments`（默认允许）                                                | ❌       |
| 可用域名         | `level.permanent_domain_ids_json` / `temp_domain_ids_json` / `agent_domain_ids_json` | ❌       |

两个入口，语义不同，别混用：

| 函数                            | 用途                                                                                    |
| ------------------------------- | --------------------------------------------------------------------------------------- |
| `resolveUserCapabilitiesById()` | **执行侧一律用它**：按 `user.id` 读库，不信任调用方传的会话字段；顺带做自动升级兜底检查 |
| `resolveUserCapabilities()`     | 只在已有用户行字段、不该写库的场景用（目前只有收件入库 `ingest.ts`）                    |

`resolveUserCapabilitiesById` 按 id 读库不是随手定的：Telegram 这类手工拼装 `SessionUser` 的入口一旦漏传 `levelId`，额度就会回落到默认等级——低等级用户绕过限额、高等级用户被误拒。补调用点只能盖住已知入口，按 id 解析能盖住所有入口。

判断「用户当前处于哪个等级」只认 `findLevel()` 一个口径：**显式 `level_id` → 找不到就回落默认等级 → 连默认等级都没有才回落代码内默认值**。能力解析、升级路径、自动升级三处都要走它，不然 `level_id` 为空（跟随默认）的用户会在不同链路里被当成不同等级。

### 1.1 域名白名单的 fail-closed

`parseDomainWhitelist()` 把两种情况严格分开：

| 存储值                                | 判定     | 执行侧行为                                                     |
| ------------------------------------- | -------- | -------------------------------------------------------------- |
| `null` / 空串                         | 未配置   | 不限制域名（`ids: null`）                                      |
| 非空合法字符串数组                    | 正常     | 仅限列表内域名                                                 |
| `'[]'`（显式空数组）                  | 空名单   | **空名单 = 拒绝全部**（`ids: []`，SQL `inArray` 生成 `false`） |
| JSON 非法 / 非数组 / 含非字符串或空串 | **损坏** | **空名单 = 拒绝全部**                                          |

- 管理员在等级编辑页主动清空白名单并保存时，`serializeDomainIds` 统一写入 `null`（明确表达「不限制」），不会存 `'[]'`。
- **删除域名时同步清理三类白名单**（`permanentDomainIdsJson` / `tempDomainIdsJson` / `agentDomainIdsJson`）中的该域名 id（与删域名同一 `db.batch` 并 `bumpLevelsVersion()`）。若某等级原本受限的白名单被删空，写入 `'[]'` 而非 `null`，因此解析为空名单拒绝全部域名，**绝不会把受限等级意外放宽到全部域名**。此时卡片显示「限 0 个域名」，管理员可在编辑页重新勾选域名（或清空保存为不限制）恢复。
- 损坏不能回落成「不限制」，否则一条脏数据就能把整个域名面放开。管理端列表会带 `permanentDomainIdsCorrupted` / `tempDomainIdsCorrupted` / `agentDomainIdsCorrupted`；管理员在编辑弹窗里重新选好域名之前禁止保存，否则一次保存就把「拒绝全部」写成了「不限制」。

### 1.2 缓存与失效

等级列表走进程内 10s TTL + `app_meta.user_levels_version` 跨实例版本号（与站点配置同一套做法）。`bumpLevelsVersion()` 除了写版本号，还会**立即清掉本实例缓存**：收紧额度、关附件、收窄白名单这类降权动作不能在本实例留下最多 10 秒的旧能力窗口。

## 2. 等级字段（`user_level`）

| 字段                        | 说明                                                                                                          |
| --------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `name`                      | 唯一，≤40 字                                                                                                  |
| `description`               | 展示文案，≤200 字                                                                                             |
| `permanent_mailbox_limit`   | 主邮箱数上限，0–100                                                                                           |
| `temp_create_per_hour`      | 别名邮箱每小时创建数，0–1000                                                                                  |
| `agent_create_per_hour`     | Agent 邮箱每小时创建数，0–1000，默认 10；0 = 关闭创建。软删 Agent 邮箱不归还当小时次数，跨小时桶由 sweep 清理 |
| `daily_send_limit`          | 每日发件上限，0–10000                                                                                         |
| `permanent_prefix_min`      | 主邮箱前缀最短长度，1–32，管理员自由设置                                                                      |
| `temp_prefix_min`           | 别名邮箱前缀最短长度，1–32，管理员自由设置                                                                    |
| `allow_send`                | 是否允许该等级发信；关闭后 `sendMail` 一律 403                                                                |
| `allow_send_attachments`    | 是否允许发送附件；关闭后带附件的发信一律 403                                                                  |
| `permanent_domain_ids_json` | 主邮箱可用域名 id；`null` = 不限（`[]` 为空名单拒绝全部，最多 200 项）                                        |
| `temp_domain_ids_json`      | 别名邮箱可用域名 id；同上                                                                                     |
| `agent_domain_ids_json`     | Agent 邮箱可用域名 id；同上（还要求域名开启 `allow_agent_create`、已验证且开启接收）                          |
| `allow_attachments`         | 关闭后收件正文照常入库，附件元数据不落库、不转存                                                              |
| `is_default`                | 注册默认等级；服务端保证全表唯一                                                                              |
| `sort_order`                | 数值越大等级越高，-1000–1000；升级路径、自动升级、升级码都靠它判高低                                          |
| `upgrade_hint`              | 额度用尽时展示给用户的引导文案                                                                                |
| `auto_upgrade_level_id`     | 自动升级目标等级；`null` = 不自动升级                                                                         |
| `auto_upgrade_after_days`   | 在本等级停留多少天后自动升级；`null` / 0 = 关闭，启用时 1–3650                                                |

Agent 邮箱（`kind='agent'`）的补充规则：长期有效（不走别名邮箱考察期），固定 `agent-` 前缀 + 1–26 位小写字母或数字（总长 ≤32），只能通过 API 创建，网页端可查看、导出、改发件名和删除（不提供面板写信/回复发件）。**发信仅限 API 通道**（`/api/v1/send` → `sendMail` 的 `channel='api'`；面板 server fn 与 Telegram 回复一律 403），不受站点 `allowTempSend` 限制，只看等级 `allow_send` 与共享的每日发件上限。

删等级有四道保护：默认等级不能删；还有用户挂在该等级就拒绝；还有升级码指向该等级也拒绝；删之前先把其它等级的 `auto_upgrade_level_id` 显式置空，不靠外键的 `ON DELETE SET NULL`（libSQL 连接池只有首个连接开了 `foreign_keys`）。

## 3. 自动升级

### 3.1 配置约束

目标等级必须**存在、不是自身、`sort_order` 严格更大**。配置端（`fns/admin/levels.ts`）与执行端（`level-upgrade.ts`）都校验这一条：否则 A→B、B→A 互相指向，用户会每隔 N 天在两级之间来回跳。两个字段必须同时给或同时为空。

### 3.2 计时起点

`user.level_since` 是进入当前等级的时间，`NULL` 表示沿用 `created_at`。

| 时机           | 是否重置 `level_since`          |
| -------------- | ------------------------------- |
| 注册           | 不写（沿用 `created_at`）       |
| 管理员改级     | 仅当 `level_id` 真的变了才重置  |
| 升级码兑换     | 重置                            |
| 自动升级       | 重置（从新等级重新起算）        |
| 迁移 0025 回填 | 存量用户统一回填为 `created_at` |

### 3.3 两条执行通道

| 通道         | 触发                          | 特点                                                                                                      |
| ------------ | ----------------------------- | --------------------------------------------------------------------------------------------------------- |
| 定时批量     | 每分钟 `sweep`                | `runAutoUpgradeSweep()` 按「配置了自动升级的等级」逐个查到期用户，每等级单轮最多 200 人，剩余留给下一分钟 |
| 能力解析兜底 | `resolveUserCapabilitiesById` | `maybeAutoUpgrade()`：未到期时纯内存判断、零写库；到期就地升级后再解析能力，所以外部 cron 没配也不会漏    |

两条通道都会命中 `level_id` 为空但实际跟随默认等级的用户（默认等级自己的规则同样生效）。写入统一走 `applyLevelChange()`，带 `WHERE level_id = expectedLevelId` 守卫：自动升级、升级码、管理员改级撞上同一用户时，后到的一方直接失败，不产生覆盖。

每次升级写 `audit_log`：`action = level.auto_upgrade`，`actorRole = system`，`meta.trigger` 为 `sweep` 或 `capability`。

> 收件链路走的是 `resolveUserCapabilities()`（按字段解析），**不触发自动升级**——收件不该写用户行。代价是附件权限这类等级变更在收件侧最多晚一个 cron 周期生效。

## 4. 升级码

### 4.1 表与字段

| 表                         | 关键字段                                                                                    | 说明                                                |
| -------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `level_upgrade_code`       | `code`(UK), `level_id`, `max_uses`, `used_count`, `starts_at`, `ends_at`, `enabled`, `note` | `max_uses` 为 `null` = 不限次数；时间窗两侧都可留空 |
| `level_upgrade_redemption` | `code_id`, `user_id`, `from_level_id`, `to_level_id`，UK(`code_id`,`user_id`)               | 既是「每人每码一次」的依据，也是升级来源台账        |

- `starts_at` = 生效时间（`null` 立即可用），`ends_at` = 失效时间（`null` 长期有效）；失效时间必须晚于生效时间。
- 修改 `max_uses` 不能低于已兑换次数，否则会出现「已用 5 次但上限 3 次」的矛盾状态。
- 删除升级码时显式删除对应兑换记录，不依赖 `ON DELETE CASCADE`。

### 4.2 码本身

随机码 16 位、字母表去掉易混淆字符（`I/O/0/1`）共 32 个字符，约 80bit 熵；展示时分段为 `ABCD-EFGH-IJKL-MNOP`。用户输入会做归一（去空格与连字符、转大写）。管理员也可自定义码：归一后必须是 6–32 位字母或数字。

码以**明文**存储：它是要被管理员复制分发的凭证，不是账号密钥。防爆破靠 80bit 熵 + 兑换接口限流，而不是靠哈希。

### 4.3 兑换判定顺序

限流 → 码存在 → 已启用 → 在时间窗内 → 剩余次数 > 0 → 目标等级仍存在 → **目标等级高于当前等级** → 写兑换记录（唯一索引保证每人每码一次）→ 条件递增次数 → 条件改级。

两条硬规则：

- **只升不降**：目标等级 `sort_order` 不高于当前等级时拒绝（含"已是该等级"）。升级码不会把用户降级。
- **每人每码一次**：靠 `level_upgrade_redemption` 的唯一索引，不是靠应用层先查后写。

### 4.4 并发口径

次数递增和改级都带 `WHERE` 守卫（`used_count < max_uses`、时间窗、`level_id = expectedLevelId`），抢不到的一方做补偿回滚：删掉刚写的兑换记录，归还扣掉的次数，不留半成品。「超额兑换」「同一用户并发兑换」「改级撞车」三种竞态都收在这套补偿里。

### 4.5 限流

复用 Better Auth 的 `rate_limit` 表，key 为 `upgrade-code:<userId>`，固定窗口 10 分钟最多 10 次（窗口外重置为 1，窗口内累加且不刷新窗口起点）。超限返回 429。

### 4.6 审计

`upgrade_code.create` / `upgrade_code.update` / `upgrade_code.delete`（管理员），`level.redeem_code`（用户本人，`meta` 带 `codeId` 与前后等级）。

## 5. 界面

| 位置                   | 内容                                                                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/admin/levels`        | 等级列表与编辑：配额、前缀最短长度、发件权限、收发附件开关、域名白名单、排序、升级文案、自动升级目标与天数；卡片展示规则与「目标等级已失效」告警 |
| `/admin/upgrade-codes` | 升级码列表、复制、启停、删除；新建时选目标等级、次数、生效/失效时间、自定义码、备注                                                              |
| `/settings/level`      | 配额卡片展示当前等级、前缀最短长度、发件权限、收发附件权限、自动升级到期时刻；升级码兑换区（兑换成功后失效配额缓存）                             |
| `/mail` 写信窗口       | 显示今日剩余发送额度（额度用尽时标红）；侧栏不再展示今日发件数量与等级                                                                           |
| 侧栏账户卡             | 昵称右侧的等级标签：等级名随 `getSessionFn` 下发（`levelId` / `levelName`），取自等级缓存，不额外查库                                            |

侧栏标签和能力解析同一口径：会话里没有显式 `levelId`（未分配或等级已删）时回落默认等级，和 `findLevel` 一致；等级缓存出故障只让标签消失，不影响会话本身。标签读的是库里的等级，自动升级到点但 cron 还没执行时可能短暂落后一档，下次会话刷新就纠正。

`getQuotaFn` 返回 `level`、`allowSend` / `allowSendAttachments` / `allowAttachments`、`permanentPrefixMin` / `tempPrefixMin`（创建弹窗与个人设置展示用；最长固定 32 位）、`upgradePaths`（排序更高的等级）、`autoUpgrade`（目标与到期毫秒时间戳）。

## 6. 代码位置

| 文件                                    | 职责                                                        |
| --------------------------------------- | ----------------------------------------------------------- |
| `src/db/schema/level.ts`                | `user_level`                                                |
| `src/db/schema/upgrade.ts`              | `level_upgrade_code` / `level_upgrade_redemption`           |
| `src/server/levels-cache.ts`            | 等级缓存、版本号失效、`findLevel`（单独拆出来避免循环依赖） |
| `src/server/levels.ts`                  | 白名单解析、能力解析、升级路径                              |
| `src/server/level-upgrade.ts`           | 自动升级（计划、兜底、批量）、升级码兑换、限流              |
| `src/server/fns/admin/levels.ts`        | 等级 CRUD 与删除保护                                        |
| `src/server/fns/admin/upgrade-codes.ts` | 升级码 CRUD、兑换记录查询                                   |
| `src/server/fns/upgrade-code.ts`        | 用户兑换入口（`requireVerifiedUser`）                       |
| `src/server/jobs/sweep.ts`              | 每分钟挂 `runAutoUpgradeSweep`，统计项 `autoUpgraded`       |
| `tests/db/levels.test.ts`               | 能力解析、缓存失效、白名单、升级路径                        |
| `tests/db/level-upgrade.test.ts`        | 自动升级与升级码兑换                                        |

## 7. 上线注意

- **必须先 `bun run db:migrate`**：0024 建等级体系并把存量用户统一挂到默认等级，0025 加自动升级、升级码与 `level_since`，0027 / 0028 把配额相关设置迁到等级，0030 增加等级的 `allow_send` / `allow_send_attachments` 开关，0037 增加 `agent_create_per_hour`（默认 10）、`agent_domain_ids_json` 与域名 `allow_agent_create`（默认开启）。
- **站点配额设置已下线**：`site_settings` 的 `default_mailbox_limit` / `default_daily_send_limit` / `default_temp_create_per_hour` / `new_account_send_cooldown_hours` / `permanent_prefix_min` / `temp_prefix_min` / `prefix_max` 全部标为废弃，只保留列避免 SQLite 破坏性迁移，能力解析不再读取。前缀最短长度只认等级；`prefix_max` 固定 32 位；发件改由等级 `allow_send` 控制，不再有注册时长冷却。
- **前缀最长固定 32 位**：不提供配置入口；只有最短长度 `permanent_prefix_min` / `temp_prefix_min` 按等级配置，管理员可自由设置 1–32。
- **发件权限与附件开关**：`allow_send` / `allow_send_attachments` 在等级中配置；`new_account_send_cooldown_hours` 与 `prefix_max` 列已废弃保留，不再参与执行。
- **配自动升级前先算一遍存量**：0025 把 `level_since` 回填为 `created_at`。规则本身默认关闭，但一旦给默认等级配了「N 天后升级」，按注册时间起算意味着迁移后可能立刻有一批存量用户满足条件并被批量升级。
- **扫一遍 `user_level` 的两个 JSON 列**：损坏值按 fail-closed 处理，对应等级会立即变成不可用任何域名。
- **升级码是明文**：后台列表与审计日志里都能看到完整码，别把后台导出当公开数据分发。

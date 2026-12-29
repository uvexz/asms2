# 更多推送方式（pushoo）

除了内置的 [Telegram Bot](./telegram.md)，用户还可以在「个人设置 → 个人资料 → 更多推送方式」中通过 [pushoo](https://twikoo.js.org/pushoo.html) 配置其他通知通道，用于接收新邮件提醒（含验证码提取）。

- 通知是**附加能力**：发送失败只写 `push_channel.last_error`，不影响邮件入库与 `ingestInbound` 的返回值。
- pushoo 只负责向各平台发送，不参与收发主链路；站点不保存任何平台账号，只保存用户填写的 token 密文。
- 支持的通道（15 个）：`bark`、`pushplus`、`serverchan`、`dingtalk`、`wecombot`、`wecom`、`feishu`、`lark`、`discord`、`ntfy`、`pushdeer`、`wxpusher`、`qmsg`、`igot`、`webhook`。Telegram 仍走现有的 Bot 绑定流程，不重复出现在 pushoo 列表里。

## 1. 用户配置

1. 打开 `/settings/profile`，找到「更多推送方式」。
2. 选择推送方式，填入对应平台的 Token / Webhook 地址，可填写可选备注（例如「我的手机」）。
3. 点击「添加推送」。每个账号最多配置 **8** 个通道；同一平台可以添加多个，便于分别设置推送范围。
4. 添加后可对每个通道独立设置：
   - **通知开关**：关闭后不再推送，但保留配置；
   - **推送范围**：全部邮件 / 仅别名邮箱 / 仅主邮箱（按 `notifyScope === kind` 精确匹配：Agent 邮箱只在「全部邮件」下推送，选「仅主邮箱」或「仅别名邮箱」均不含 Agent 邮箱）；
   - **测试**：向该通道发送一条测试消息（每用户每分钟最多 5 次）。
5. 点击「刷新」可查看最近推送时间与最近错误。

Token 只以 AES-256-GCM 密文（`encryptSecret()`）存库，接口只回末四位，不会回显明文。

## 2. Token 获取与格式

详细获取步骤见 [pushoo 文档](https://twikoo.js.org/pushoo.html)；设置页会在选中通道后展示该通道的填写格式、获取步骤与注意事项：

| 通道         | Token 格式 / 说明                                                                  |
| ------------ | ---------------------------------------------------------------------------------- |
| `bark`       | Bark App 中的设备推送地址或 Key                                                    |
| `pushplus`   | pushplus.plus 的 token                                                             |
| `serverchan` | sct.ftqq.com 的 SendKey（支持 `scx-` / `sctp` 前缀）                               |
| `dingtalk`   | 群机器人 Webhook 或 access_token；消息标题以「新邮件」开头，关键词请设为「新邮件」 |
| `wecombot`   | 企业微信群机器人 Webhook 里的 `key`                                                |
| `wecom`      | `企业ID#应用Secret#应用ID`                                                         |
| `feishu`     | 飞书群机器人 Webhook 或 access_token；关键词请设为「新邮件」                       |
| `lark`       | Lark 群机器人 Webhook 或 access_token；关键词请设为「新邮件」                      |
| `discord`    | Discord Webhook URL 或 `id#token`                                                  |
| `ntfy`       | topic 名；自建实例填完整 URL                                                       |
| `pushdeer`   | PushDeer Key                                                                       |
| `wxpusher`   | `appToken#topicId`，多个 topic 用逗号分隔                                          |
| `qmsg`       | Qmsg 酱的 KEY                                                                      |
| `igot`       | iGot 推送 key                                                                      |
| `webhook`    | 接收 POST 请求的 `http(s)://` 地址                                                 |

## 3. 推送内容

推送正文使用 Markdown 生成，由 pushoo 自动适配各平台（不支持 Markdown 的平台转纯文本）：

- 标题：`新邮件 · 主邮箱` / `新邮件 · 别名邮箱` / `新邮件 · Agent 邮箱`（跟随通道创建时的界面语言；Agent 邮箱仅在推送范围为「全部邮件」时推送）
- 正文：收件地址、发件人、主题、验证码（若识别到）、摘要（300 字内）、时间、网页查看链接
- 验证码提取规则与 Telegram 共用 `src/server/mail/notification-text.ts`
- 被判定为垃圾邮件 / 回收站的邮件不推送；封禁账号与未完成邮箱验证的账号不推送

## 4. 数据表

表 `push_channel`（`src/db/schema/push.ts`）：

| 字段                           | 说明                                |
| ------------------------------ | ----------------------------------- |
| `id`                           | nanoid 主键                         |
| `user_id`                      | 所属用户；所有查询都必须带 `userId` |
| `channel`                      | pushoo 通道名                       |
| `token_enc` / `token_last4`    | Token 密文与末四位                  |
| `label` / `locale`             | 备注与创建时语言                    |
| `notify_enabled`               | 通知开关                            |
| `notify_scope`                 | `all` / `temp` / `permanent`        |
| `last_notified_at`             | 最近成功推送时间                    |
| `last_error` / `last_error_at` | 最近失败原因（最多 300 字）         |
| `created_at` / `updated_at`    | 创建 / 更新时间                     |

注销账号时由 `purgeUserAccount` 显式删除该表的行（不依赖 `ON DELETE CASCADE`）。

## 5. 安全与限制

- **SSRF 防护**：`webhook` 与 URL 形态的 `bark` / `ntfy` / `discord` 只允许公网 http(s) 地址，拒绝本机、回环、内网、链路本地与保留地址以及带账号密码的 URL（私网判定与服务商 `baseUrl` 共用 `isPrivateHost` 的完整 IPv6 分组解析，覆盖 WHATWG URL 归一后的 `::ffff:7f00:1` 十六进制映射、`::/96`、`fec0::/10`、`ff00::/8`、嵌入私网 IPv4 的 NAT64 `64:ff9b::/96` 与 6to4 `2002::/16` 等）。
- `webhook` 通道只发 POST，发送时**不走 pushoo 包装层**，改用原生 `fetch` 并强制 `redirect: 'error'`（拒绝跟随 301/302 跳转到内网地址）+ `AbortController` 在 10s 超时真正中断底层连接，且发送前二次调用 `assertPublicHttpUrl` 校验 URL（拦截历史遗留或绕过保存入口写入的内网地址）。请求体保持 pushoo 兼容格式 JSON `{ title?, content }`。
- **出站超时**：单次 pushoo 调用最多等待 10 秒，失败归一为 `lastError`；入站通知的多个通道并行发送。
- **测试限流**：同一用户测试推送每分钟最多 5 次，超过返回 `rate_limited`。
- **服务端守卫**：查看/更新/删除使用 `requireUser()`，新增与测试使用 `requireVerifiedUser()`；所有数据库操作都按 `userId` 过滤。
- **最佳努力**：pushoo 返回 `{ error }` 或各平台 HTTP 200 但业务码失败（但钉钉/企业微信 `errcode`、飞书 `code`、Server 酱 `code` 等）都会被识别为失败，不会误报成功。

## 6. 排障

| 现象                              | 排查                                                                                     |
| --------------------------------- | ---------------------------------------------------------------------------------------- |
| 通道一直显示最近错误              | 先点「测试」定位：token 是否失效、平台是否限制出口 IP（如企业微信应用报 `60020`）        |
| 钉钉 / 飞书 / Lark 返回关键词错误 | 群机器人安全设置里的关键词改成「新邮件」，或改用「加签」等其他校验方式                   |
| 钉钉 / 飞书收不到                 | 确认消息没有被平台拦截；查看通道下方的 `last_error`                                      |
| Webhook / 自建 ntfy 被拒绝        | 只能使用公网可达地址，本机与内网地址会在添加时被拒绝                                     |
| 收不到推送但测试成功              | 检查通道开关、推送范围是否覆盖该邮箱类型；垃圾箱 / 回收站邮件按设计不推送                |
| Serverless 上偶发延迟/丢失        | 推送在收件响应后异步执行，受宿主 `waitUntil` 与 4 秒兜底等待窗口限制（与 Telegram 相同） |

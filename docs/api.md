# 对外 API

面向脚本与第三方集成。面板本身走 server function，不经过这里。

## 1. 鉴权

在「个人设置 → API 访问」（`/settings/api`）创建 API Key（只显示一次），请求头二选一：

```
x-api-key: asms_xxx
Authorization: Bearer $ASMS_API_KEY
```

- Key 存哈希，也有限流：每个 Key 120 次/分钟，数字由服务端统一配置。API 管理页的普通 Key 面板创建不限期、不带 metadata 的 Key；「AI Agent 邮箱接入」卡片可一键创建 `metadata.scope='agent'` 的专用 Agent Key。要指定 `metadata.mailboxId`（绑定单邮箱）或过期时间，目前得在调用 Better Auth API 创建时传。
- 绑定了 `metadata.mailboxId` 之后，发信只能从这个邮箱出，列邮件、列邮箱也只看到它，新建邮箱或别名同样不行。
- **专用 Agent API Key（`metadata.scope='agent'`）**：推荐交给 AI Agent 使用，在「个人设置 → API 访问」（`/settings/api`）的「AI Agent 邮箱接入」卡片一键创建（写入 `metadata.scope='agent'`）。该 Key **只能创建和操作 Agent 邮箱（`kind='agent'`）**：只能列出/读取/标记已读/发送/删除 Agent 邮箱，`GET /api/v1/mailboxes` 只返回 Agent 邮箱，`POST /api/v1/aliases` 与非 `kind='agent'` 的新建请求一律返回 403；访问非 Agent 邮箱的邮件或发件同样返回 403，访问非 Agent 邮箱的附件返回 404。普通 Key（不带 `scope='agent'`）行为不变，也可以创建和使用 Agent 邮箱。Key 列表中 Agent 专用 Key 会显示紫色 `Agent` 标签。
- 接入 Prompt：在 `/settings/api` 的「AI Agent 邮箱接入」卡片可复制两种版本——刚创建 Agent Key 后点击「复制完整 Prompt（含 Key）」会得到已内嵌真实 Key 与当前站点地址的完整英文 Prompt；平时可点「复制 Prompt 模板（不含 Key）」，模板中 Key 位置为 `<PASTE_YOUR_AGENT_API_KEY>`。Prompt 涵盖域名发现、建邮箱、轮询收信、读详情/下附件、回信、幂等重试与清理规则。
- Key 过期、被吊销返回 401；用户被封禁，或站点要求验证邮箱而账号未验证，返回 403。

## 2. 发信

`POST /api/v1/send`

```json
{
  "fromMailboxId": "mb_xxx",
  "to": ["alice@example.com"],
  "cc": [],
  "bcc": [],
  "subject": "Hello",
  "text": "纯文本正文",
  "html": "<p>可选，传了就以 HTML 为准</p>",
  "attachments": [
    { "filename": "a.txt", "content": "base64…", "contentType": "text/plain" }
  ]
}
```

| 字段             | 必填     | 说明                                                                                                                                                         |
| ---------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `fromMailboxId`  | ✅       | 必须是自己的邮箱；别名邮箱需站点开启 `allowTempSend`；Agent 邮箱不受 `allowTempSend` 限制（只受等级 `allowSend` 与每日发件配额约束）；Key 绑定了邮箱时可省略 |
| `to`             | ✅       | 字符串或数组                                                                                                                                                 |
| `cc` / `bcc`     | —        | 同上；`to + cc + bcc` 去重后合计最多 20 个                                                                                                                   |
| `subject`        | —        | 为空时使用 `(无主题)`                                                                                                                                        |
| `text` / `html`  | 至少一个 | 纯文本会按空行转段落                                                                                                                                         |
| `attachments`    | —        | 最多 3 个，单封合计 ≤10MB，`content` 为合法 base64                                                                                                           |
| `idempotencyKey` | —        | 同一封邮件重试时必须复用；缺省时由服务端生成并随成功结果返回                                                                                                 |
| `inReplyTo`      | —        | 回复的本站邮件内部 `id`（不是邮件地址，≤64 位）：带上 `In-Reply-To` / `References` 归入同一会话                                                              |

成功：

```json
{
  "ok": true,
  "data": {
    "id": "msg_x",
    "providerMessageId": "re_x",
    "subject": "Hello",
    "to": ["alice@example.com"]
  }
}
```

约束：

- 别名邮箱默认不能发信。
- **Agent 邮箱仅能通过 API 发信**：服务端 `sendMail` 校验发件通道 `channel`，只有 `POST /api/v1/send` 以 `channel: 'api'` 调用放行；网页面板的写信/回复 server fn 与 Telegram 回复均以非 API 通道被拒绝（403，提示 `Agent 邮箱仅支持通过 API 发信`）。网页端写信人下拉框不包含 Agent 邮箱，阅读页对 Agent 邮箱禁用回复/转发。Agent 邮箱收件与阅读仍可在网页端正常进行。
- 每日配额由用户等级决定（默认等级 5 封，按站点时区零点重置），超额返回 429。额度解析见 [levels.md](./levels.md)。
- 服务商失败返回 502；明确失败会回滚配额，网络超时不会。

### 发送状态查询

`GET /api/v1/send?idempotencyKey=<key>&fromMailboxId=<id>`

返回 `status`（`pending` / `processing` / `submitted` / `succeeded` / `failed` / `uncertain`）。
`uncertain` 表示服务商可能已受理，**不要用新幂等键重发**；先核对服务商后台，再用同键查询或人工对账。

## 3. 读邮件

`GET /api/v1/messages`

| 参数        | 说明                                                                                                              |
| ----------- | ----------------------------------------------------------------------------------------------------------------- |
| `id`        | 传了则返回单封详情（含正文与附件元数据）                                                                          |
| `folder`    | `inbox`（默认）/ `sent` / `trash` / `spam` / `archive`                                                            |
| `mailboxId` | 限定邮箱；Key 绑定邮箱时自动使用。Agent Key 指定非 Agent 邮箱的 `mailboxId` 返回 403，不指定时自动只查 Agent 邮箱 |
| `after`     | 增量拉取：Unix 毫秒时间戳，只返回 `receivedAt > after` 的邮件（可与 `cursor` 同用）                               |
| `q`         | 主题或发件人模糊匹配                                                                                              |
| `cursor`    | 上一页返回的 `nextCursor`                                                                                         |
| `limit`     | 1–50，默认 30                                                                                                     |
| `view`      | `thread`（按会话折叠，默认）/ `flat`（扁平列表，Agent Key 不传时默认 `flat`）                                     |

列表响应：

```json
{
  "ok": true,
  "data": {
    "items": [
      {
        "id": "msg_x",
        "mailboxAddress": "hello@mail.example.com",
        "direction": "inbound",
        "fromAddress": "alice@example.com",
        "subject": "Hi",
        "snippet": "…",
        "isRead": false,
        "hasAttachments": true,
        "receivedAt": 1795012419000
      }
    ],
    "nextCursor": "1795012419000_msg_x"
  }
}
```

`nextCursor` 为 `null` 表示没有更多。时间为 Unix 毫秒。`view=thread`（非 Agent Key 默认）按会话折叠、每线程返回最新一封；`view=flat`（Agent Key 默认，适合轮询）按 `receivedAt DESC, id DESC` 直接沿索引范围扫描，不做窗口函数折叠，单封独立返回并固定 `threadCount=1`、`threadUnread` 等于本封的 `!isRead`。详情接口返回单封完整正文。Agent Key 读取非 Agent 邮箱的邮件详情返回 403。

### 标记已读 / 未读

`PATCH /api/v1/messages`

```json
{ "id": "msg_x", "isRead": true }
```

返回 `{ ok: true, data: { id, isRead, mailboxId, unreadCount } }`，其中 `unreadCount` 为该邮箱当前收件箱未读数。Key 越权（绑定其他邮箱或 Agent Key 操作非 Agent 邮箱）返回 403。

## 4. 邮箱

`GET /api/v1/mailboxes?limit=50&kind=agent` → 自己的邮箱列表（含 `id`、`address`、`kind`（`permanent` / `temp` / `agent`）、`expiresAt`、`retained`、`unreadCount` 等）；`limit` 1–200（默认 200），支持 `cursor` keyset 翻页（按 `createdAt DESC, id DESC` 排序，同秒并列不漏不重），响应顶层 `nextCursor` 为 `null` 表示没有下一页，`data` 仍为数组以保持兼容。旧 `offset` 参数仅为向后兼容保留，新调用建议传 `nextCursor`。可选 `kind` 参数（`permanent` / `temp` / `agent`）按类型过滤；专用 Agent Key 强制只返回 `kind='agent'` 的邮箱（即使指定其他 `kind`）。

`GET /api/v1/domains?kind=agent` → 查询可用于新建某类邮箱的域名（`kind` 默认 `agent`，可选 `permanent` / `temp`；Agent 专用 Key 只能查 `agent`）：

```json
{
  "ok": true,
  "data": {
    "allowUserDomainChoice": true,
    "items": [
      { "id": "dom_x", "hostname": "mail.example.com", "isDefault": true }
    ]
  }
}
```

- `allowUserDomainChoice` 为 `false` 时，创建邮箱请省略 `domain` / `domainId`，由服务端选默认域名。

`POST /api/v1/mailboxes`

```json
{
  "kind": "permanent",
  "localPart": "hello",
  "domainId": "dom_x",
  "displayName": "可选，主邮箱发件名"
}
```

- `kind`：`permanent`（默认）、`temp` 或 `agent`。
- `localPart`：`permanent` / `temp` 必填；`kind='agent'` 时可省略（自动生成 `agent-` + 10 位随机小写字母数字）。
- `domain`：**仅 `kind='agent'` 可用**的域名主机名字段（如 `"mail.example.com"`），与 `domainId` 二选一；两者同时传且不一致返回 400。其他 `kind` 传 `domain` 返回 400。
- `displayName`：可选，主邮箱 / Agent 邮箱发件时显示的名称；留空时使用账号昵称。别名邮箱的该字段仍作为 addy.io 备注使用（见第 5 节），不能通过面板配置发件名。
- 前缀规则：主邮箱/别名邮箱仅 `[a-z0-9]`，最长固定 32 位，最短长度按账号等级（默认主邮箱 3 位、别名邮箱 8 位）。**Agent 邮箱固定 `agent-` 开头 + 1–26 位 `[a-z0-9]`**（总长 ≤32，后缀不能带连字符或下划线）。
- 域名必须已验证、开启接收，且对该类型开启了「允许新建」（Agent 邮箱对应独立的域名开关 `allow_agent_create`，默认开启）。
- 主邮箱受用户等级配额限制；别名邮箱按等级 `tempCreatePerHour` 做每小时频率限制；**Agent 邮箱按等级 `agentCreatePerHour` 做每小时创建限制（默认 10 个/小时，0 表示不允许创建）**，软删 Agent 邮箱**不归还**当小时次数，超额返回 429 `rate_limited`。
- 等级配置了对应类型的域名白名单（`agentDomainIds` 等）时，只能在白名单内的域名上建邮箱。
- **Agent 邮箱生命周期**：`kind='agent'` 长期有效（`expiresAt` 为 `null`），不套用别名邮箱的 1 小时考察期；只能经 API 创建（网页端「创建邮箱」弹窗的类型切换将「Agent 邮箱」作为主邮箱、别名邮箱平行的第三个标签，展示用途介绍，底部按钮一键跳转至 `/settings/api` 的 Agent 接入卡片，不在弹窗内直接创建）。网页端邮箱列表、管理邮箱页与命令面板会展示 Agent 邮箱（带 Agent 分类/标记），可查看邮件、导出、改发件名和手动删除；**不能在网页面板发件或回复，仅可通过 `/api/v1/send` 发件**。
- Agent 专用 Key（`metadata.scope='agent'`）调用 `POST /api/v1/mailboxes` 时 `kind` 只能是 `'agent'`，否则 403；绑定了 `mailboxId` 的 Key 一律不能新建。

`DELETE /api/v1/mailboxes?id=<mailboxId>` → 软删邮箱（与面板删除一致走墓碑化与事件通知）。返回 `{ ok: true, data: { id } }`。Key 越权删除非作用域邮箱返回 403；邮箱不存在返回 404。软删 Agent 邮箱不归还当小时创建次数。

### Agent 邮箱快速闭环示例

用专用 Agent Key（或普通未绑定 Key）走一遍「建邮箱 → 收信 → 读正文 → 回信 → 清理」：

```bash
export BASE="https://mail.example.com"
export KEY="asms_agent_xxx"   # /settings/api 生成的专用 Agent Key

# 1. 看可用域名（也可以直接跳过这一步，让服务端用默认域）
curl -sS "$BASE/api/v1/domains?kind=agent" -H "Authorization: Bearer $KEY"

# 2. 建一个 agent-* 邮箱；省略 localPart 则随机生成 agent- + 10 位后缀
curl -sS -X POST "$BASE/api/v1/mailboxes" \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"kind":"agent","domain":"mail.example.com"}'
# → data.id = 记下 mailboxId，data.address = agent-xxxxxxxxxx@mail.example.com

# 3. 轮询收件（after 为上次见过的最大 receivedAt 毫秒值，首次可不带）
curl -sS "$BASE/api/v1/messages?mailboxId=<MAILBOX_ID>&folder=inbox&limit=20&after=1795012419000" \
  -H "Authorization: Bearer $KEY"

# 4. 读单封正文，并标记已读
curl -sS "$BASE/api/v1/messages?id=<MESSAGE_ID>" -H "Authorization: Bearer $KEY"
curl -sS -X PATCH "$BASE/api/v1/messages" \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"id":"<MESSAGE_ID>","isRead":true}'

# 5. 从该 Agent 邮箱回信（inReplyTo 传内部邮件 id，idempotencyKey 重试时保持不变）
curl -sS -X POST "$BASE/api/v1/send" \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"fromMailboxId":"<MAILBOX_ID>","to":["sender@example.com"],"subject":"Re: Hi","text":"收到","inReplyTo":"<MESSAGE_ID>","idempotencyKey":"task-42-reply-1"}'

# 6. 用完后删除（软删，不归还当小时创建次数）
curl -sS -X DELETE "$BASE/api/v1/mailboxes?id=<MAILBOX_ID>" -H "Authorization: Bearer $KEY"
```

### 附件下载（支持 API Key）

`GET /api/attachments/{attachmentId}`

- 支持浏览器会话 Cookie，或 `x-api-key` / `Authorization: Bearer` API Key 鉴权（带 API Key 头时优先走 Key 鉴权）。需要账号未封禁且满足邮箱验证要求，并开启对象存储下载。
- Key 绑定了 `metadata.mailboxId` 时只能下载该邮箱的附件；Agent 专用 Key 只能下载 Agent 邮箱的附件。范围外的附件统一返回 404（避免跨邮箱枚举），其余格式/归属规则与网页端一致。
- 成功返回 HTTP 302 跳转到短时有效的预签名 URL（5 分钟）；脚本请跟随重定向（如 `curl -L`）。

## 5. addy.io 兼容接口(Bitwarden)

Bitwarden 的「生成器 → 用户名 → 转发邮箱别名 → Addy.io」会请求
`POST {baseUrl}/api/v1/aliases`。本站接了这个协议，用来直接创建别名邮箱。

请求体（Bitwarden 只会发这两个字段）：

```json
{
  "domain": "mail.example.com",
  "description": "Bitwarden (github.com)"
}
```

- `domain` 可省略，缺省用站点的默认别名域；传了的话，必须已验证、开启接收并允许创建别名邮箱。
- 站点关闭「允许用户选择域名」时，只接受默认别名域。
- `description` 最长 200 字符；写进邮箱备注时会截到 60 字符（响应里回显的是请求值）。
- 每次创建的都是随机前缀的**别名邮箱**；考察期内收到任意一封邮件就永久保留，超时没收到就失效。
- 本站不做转发：邮件只能在本站邮箱里看，不会转去别的地址。
- Key 绑定了 `metadata.mailboxId` 或是专用 Agent Key（`metadata.scope='agent'`）都不能创建别名，返回 403。

成功（HTTP 201）：

```json
{
  "data": {
    "id": "mb_xxx",
    "email": "liuxiang1998@mail.example.com",
    "description": "Bitwarden (github.com)",
    "domain": "mail.example.com",
    "active": true,
    "created_at": "2026-12-02T07:00:00.000Z",
    "expires_at": "2026-12-02T08:00:00.000Z",
    "retained": false
  }
}
```

Bitwarden 配置：

| 字段            | 值                                                                |
| --------------- | ----------------------------------------------------------------- |
| Self-hosted URL | 本站地址，不带结尾斜杠，例如 `https://mail.example.com`           |
| API Key         | 在 `/settings/api` 创建、未绑定单个邮箱的 Key                     |
| Email domain    | 站点开启「允许创建别名邮箱」的域名，可在 `/settings/api` 直接复制 |

需要在浏览器里直接发起请求的客户端也能用：接口支持 `OPTIONS` 预检，并返回 CORS 头。

## 6. 导出

两个接口都要求会话登录，只能导出当前用户自己的邮件；响应带 `Content-Disposition: attachment`。

### 单封 EML

`GET /api/messages/{messageId}/eml`

返回 `message/rfc822`。包含发件人、收件人、抄送、主题、日期、Message-ID、Reply-To、会话头与正文；
已转存到对象存储的附件以 base64 写入 `multipart/mixed`，未转存的附件省略，并在
`X-ASMS2-Export-Note` 中说明数量。

### 邮箱 MBOX

`GET /api/mailboxes/{mailboxId}/export?format=mbox&folder=all`

- `folder`：`all`（默认，不含回收站）/ `inbox` / `sent` / `spam` / `archive`。
- 每条邮件以 `From <发件人> <日期>` 分隔，正文使用 base64，避免 `From ` 行转义问题。
- 单次最多 5000 封，超出返回 413；响应头 `X-ASMS2-Export-Count` 给出实际封数。
- 邮箱必须属于当前用户；不存在或无权访问返回 404。

## 7. 错误码

出错时一律是这个形状，前端可以直接按 `code` 分支：

```json
{
  "ok": false,
  "error": {
    "code": "quota_exceeded",
    "message": "今日发件额度已用完（5 封/天）"
  }
}
```

| code                    | HTTP | 场景                                                                                           |
| ----------------------- | ---- | ---------------------------------------------------------------------------------------------- |
| `unauthorized`          | 401  | 缺少/无效 API Key                                                                              |
| `forbidden`             | 403  | 越权、账号被封禁、Key 绑定单邮箱后新建、Agent Key 访问/新建非 Agent 邮箱                       |
| `validation_failed`     | 400  | 参数不合法（前缀过短、地址格式错）                                                             |
| `forbidden`             | 403  | 当前等级不允许发信或发送附件                                                                   |
| `not_found`             | 404  | 邮箱/邮件不存在或已过期                                                                        |
| `address_taken`         | 409  | 地址被占用或仍在冷却期                                                                         |
| `mailbox_limit_reached` | 409  | 主邮箱达上限                                                                                   |
| `quota_exceeded`        | 429  | 当日发件额度用尽                                                                               |
| `rate_limited`          | 429  | 频率限制（含 API Key 120 次/分钟、别名或 Agent 邮箱每小时创建上限，或 Agent 每小时上限配为 0） |
| `provider_error`        | 502  | 服务商调用失败                                                                                 |
| `provider_retryable`    | 503  | 服务商明确未受理（429/408），可同键重试                                                        |
| `send_uncertain`        | 503  | 服务商可能已受理，需人工核对                                                                   |
| `conflict`              | 409  | 幂等键已用于另一份内容                                                                         |
| `internal`              | 500  | 未预期错误                                                                                     |
| `not_implemented`       | 501  | 服务商能力未接入                                                                               |

## 8. 收件 Webhook（服务商 → 本站）

`POST /api/webhooks/{provider}/{endpointId}`

- 由服务商调用，不使用 API Key；用端点签名密钥验签。
- 幂等键：`(endpointId, providerEventId)`。
- 返回：成功 200；验签失败 401；可恢复错误 5xx（触发重试）；地址不存在等永久错误 200 + 落墓碑。

详见 [providers/resend.md](./providers/resend.md#23-webhook)。

Cloudflare Email Routing 没有直接填 URL 的 Webhook，由管理后台生成的 Worker 用同一套 Standard Webhooks 头（`webhook-id` / `webhook-timestamp` / `webhook-signature`）签名后推送到本站；部署步骤见 [providers/cloudflare.md](./providers/cloudflare.md)。

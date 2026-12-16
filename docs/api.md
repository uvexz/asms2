# 对外 API

面向脚本与第三方集成。面板本身走 server function，不经过这里。

## 1. 鉴权

在「个人设置 → API 访问」（`/settings/api`）创建 API Key（只显示一次），请求头二选一：

```
x-api-key: asms_xxx
Authorization: Bearer $ASMS_API_KEY
```

- Key 存哈希，也有限流：每个 Key 120 次/分钟，数字由服务端统一配置。API 管理页只能创建不限期的默认 Key；要指定 `metadata.mailboxId` 或过期时间，目前得在调用 Better Auth API 创建时传。
- 绑定了 `metadata.mailboxId` 之后，发信只能从这个邮箱出，列邮件、列邮箱也只看到它，新建邮箱或别名同样不行。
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

| 字段             | 必填     | 说明                                                                         |
| ---------------- | -------- | ---------------------------------------------------------------------------- |
| `fromMailboxId`  | ✅       | 必须是自己的邮箱；别名邮箱需站点开启 `allowTempSend`；Key 绑定了邮箱时可省略 |
| `to`             | ✅       | 字符串或数组                                                                 |
| `cc` / `bcc`     | —        | 同上；`to + cc + bcc` 去重后合计最多 20 个                                   |
| `subject`        | —        | 为空时使用 `(无主题)`                                                        |
| `text` / `html`  | 至少一个 | 纯文本会按空行转段落                                                         |
| `attachments`    | —        | 最多 3 个，单封合计 ≤10MB，`content` 为合法 base64                           |
| `idempotencyKey` | —        | 同一封邮件重试时必须复用；缺省时由服务端生成并随成功结果返回                 |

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
- 每日配额由用户等级决定（默认等级 5 封，按站点时区零点重置），超额返回 429。额度解析见 [levels.md](./levels.md)。
- 服务商失败返回 502；明确失败会回滚配额，网络超时不会。

### 发送状态查询

`GET /api/v1/send?idempotencyKey=<key>&fromMailboxId=<id>`

返回 `status`（`pending` / `processing` / `submitted` / `succeeded` / `failed` / `uncertain`）。
`uncertain` 表示服务商可能已受理，**不要用新幂等键重发**；先核对服务商后台，再用同键查询或人工对账。

## 3. 读邮件

`GET /api/v1/messages`

| 参数        | 说明                                                   |
| ----------- | ------------------------------------------------------ |
| `id`        | 传了则返回单封详情（含正文与附件元数据）               |
| `folder`    | `inbox`（默认）/ `sent` / `trash` / `spam` / `archive` |
| `mailboxId` | 限定邮箱；Key 绑定邮箱时自动使用                       |
| `q`         | 主题或发件人模糊匹配                                   |
| `cursor`    | 上一页返回的 `nextCursor`                              |
| `limit`     | 1–50，默认 30                                          |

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

`nextCursor` 为 `null` 表示没有更多。时间为 Unix 毫秒。

## 4. 邮箱

`GET /api/v1/mailboxes?offset=0` → 自己的邮箱列表（含 `expiresAt`、`retained`、`unreadCount`）；单页最多 200 条，用 `offset` 翻页。

`POST /api/v1/mailboxes`

```json
{
  "kind": "permanent",
  "localPart": "hello",
  "domainId": "dom_x",
  "displayName": "可选，主邮箱发件名"
}
```

- `kind`：`permanent`（默认）或 `temp`。
- `displayName`：可选，主邮箱发件时显示的名称；留空时使用账号昵称。别名邮箱的该字段仍作为 addy.io 备注使用（见第 5 节），不能通过面板配置发件名。
- 前缀规则：仅 `[a-z0-9]`，最长固定 32 位，最短长度按账号等级（默认主邮箱 3 位、别名邮箱 8 位）。
- 域名必须已验证、开启接收，且对该类型开启了「允许新建」。
- 主邮箱受用户等级配额限制；别名邮箱不限量但有每小时创建频率限制（上限同样来自等级）。
- 等级配置了域名白名单时，只能在白名单内的域名上建邮箱。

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
- Key 绑定了 `metadata.mailboxId` 就不能创建别名，返回 403。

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

| code                    | HTTP | 场景                                    |
| ----------------------- | ---- | --------------------------------------- |
| `unauthorized`          | 401  | 缺少/无效 API Key                       |
| `forbidden`             | 403  | 越权、账号被封禁、Key 绑定单邮箱后新建  |
| `validation_failed`     | 400  | 参数不合法（前缀过短、地址格式错）      |
| `forbidden`             | 403  | 当前等级不允许发信或发送附件            |
| `not_found`             | 404  | 邮箱/邮件不存在或已过期                 |
| `address_taken`         | 409  | 地址被占用或仍在冷却期                  |
| `mailbox_limit_reached` | 409  | 主邮箱达上限                            |
| `quota_exceeded`        | 429  | 当日发件额度用尽                        |
| `rate_limited`          | 429  | 频率限制                                |
| `provider_error`        | 502  | 服务商调用失败                          |
| `provider_retryable`    | 503  | 服务商明确未受理（429/408），可同键重试 |
| `send_uncertain`        | 503  | 服务商可能已受理，需人工核对            |
| `conflict`              | 409  | 幂等键已用于另一份内容                  |
| `internal`              | 500  | 未预期错误                              |
| `not_implemented`       | 501  | 服务商能力未接入                        |

## 8. 收件 Webhook（服务商 → 本站）

`POST /api/webhooks/{provider}/{endpointId}`

- 由服务商调用，不使用 API Key；用端点签名密钥验签。
- 幂等键：`(endpointId, providerEventId)`。
- 返回：成功 200；验签失败 401；可恢复错误 5xx（触发重试）；地址不存在等永久错误 200 + 落墓碑。

详见 [providers/resend.md](./providers/resend.md#23-webhook)。

Cloudflare Email Routing 没有直接填 URL 的 Webhook，由管理后台生成的 Worker 用同一套 Standard Webhooks 头（`webhook-id` / `webhook-timestamp` / `webhook-signature`）签名后推送到本站；部署步骤见 [providers/cloudflare.md](./providers/cloudflare.md)。

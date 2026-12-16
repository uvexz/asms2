# Mailtrap 接入

## 1. 边界

Mailtrap 收发用的是两套独立 API，适配器写在 `src/server/providers/mailtrap.ts`：

- 发信走 `POST https://send.api.mailtrap.io/api/send`，头 `Authorization: Bearer <token>`。
- 收件和域名管理走 `https://mailtrap.io/api/*`，包括 `/api/inbound/...` 和 `/api/domains/...`。
- `API Base URL` 因此只作用于**管理侧**。发信地址是写死的，别让 `/api/send` 拼到 `mailtrap.io` 上。
- Account ID 用不着。用到的接口就 `/api/domains` 和 `/api/inbound/inboxes/{inbox_id}/...`，路径里都没有账号 ID。

> 协议跟 Resend 不兼容：发信字段形状不一样（`from` 得是对象、`reply_to` 只收单个对象、附件字段是 `content`/`filename`/`type`），验签走 `Mailtrap-Signature` 不是 Svix。所以单独写了适配器。

## 2. 接入步骤

### 2.1 API Token

在 Mailtrap 控制台 → Settings → API Tokens 创建 Token，权限至少开到：

- Email Sending（发信）
- Inbound（读收件）
- 域名读写（自动创建 / 刷新域名要用）

然后到「管理后台 → 服务商」填入，类型选 `Mailtrap`。Token 加密存储，界面只显示末四位。

### 2.2 域名（发信）

添加域名时后台调 `POST /api/domains`，body 是 `{ "domain": { "domain_name": "example.com" } }`，返回的 `dns_records` 原样写进 `dnsRecordsJson`：

- `spf`（TXT）、`dkim1` / `dkim2`（CNAME）、`dmarc`（TXT）这几条缺了发不了信；
- 记录里的 `key` 当标签显示，`status` 的 `pass` / `fail` / `unchecked` / `missing` / `softfail` / `network_error` 原样透出。

状态映射：

| Mailtrap 状态                                          | 本地 `domain.status` |
| ------------------------------------------------------ | -------------------- |
| `dns_verified = true` 且 `compliance_status=compliant` | `verified`           |
| `non_compliant` / `suspended` / `demo_exhausted`       | `failed`             |
| 其余（DNS 未过、合规审核中、缺公司信息等）             | `pending`            |

**Mailtrap 没有「立即验证」接口**。`GET /api/domains/{id}` 本身就会重跑 DNS 检查，所以后台「验证」按钮只是刷新，不会抛错——好处是管理员能看清具体哪条记录没过。

> DNS 通过后还有一道合规审核，通常几分钟。`compliant` 之前本地一直是 `pending`，发信会被拦，这是预期行为，不是配置错了。

### 2.3 收件（Inbound 收件箱）

Mailtrap 入站是 catch-all：一个域名只能挂一个收件箱，跟本站「一个域名下多个邮箱」的模型正好对得上。

1. Mailtrap 控制台 → Inbound → 先建 folder，再在里面建 inbox。
2. 建的时候选 **custom domain**，传 `domain_id`（就是 2.2 里那个发送域名的 ID）。inbox 地址显示成 `*@your-domain.com`。
3. 把返回的 MX（`inbound_mx` 记录）发布到 DNS：`<你的域名> MX ...`。域名已经有 MX 了（Google Workspace / M365）就**别**开，换独立子域。
4. 也能在控制台打开域名的 `inbound_enabled`（`PATCH /api/domains/{id}`，body `{ "domain": { "inbound_enabled": true } }`），刷新域名后 DNS 列表会多出 `inbound_mx`。

适配器**不会**在建域名时顺手开入站。开入站要改 MX，会接管这个名字下的全部邮件，得管理员显式确认（跟 Groundmail 一个做法）。

### 2.4 Webhook

入站事件和发信事件在 Mailtrap 是两类 Webhook，但都可以打到同一个本站端点：

- URL：`https://<你的域名>/api/webhooks/mailtrap/<endpointId>`
- 收件：类型选 **Inbound Inboxes**，选中 2.3 建的收件箱。
- 投递状态：类型选 **Email Sending**，订阅 `delivery` / `bounce` / `soft bounce` / `spam` / `suspension` / `reject`。
- Secret：填 Webhook 详情里的 signing secret（32 位十六进制），**原文**粘回端点，别解码。

Webhook 是**批量推送**的：Mailtrap 大约每 30 秒把事件合成一个 `{ "events": [...] }`（最多 500 条）再发。适配器逐条去重处理；同一批里部分失败会返回 5xx，Mailtrap 重投时已处理的事件会被去重键挡掉。

## 3. 验签

- 验签头是 `Mailtrap-Signature`，**没有**时间戳也没有前缀。
- 签名算法：`HMAC-SHA256(原始请求体)` 取小写十六进制，密钥用 32 位 secret **原文**，不做 hex 解码。
- 必须拿原始请求体算；解析后再序列化肯定对不上。
- 比较用 `timingSafeEqual`。对不上直接 401，不写事件表。
- 失败重投每 5 分钟一次，最多 40 次。这期间 webhook 可能被暂停，得去控制台重新启用。

## 4. 发件规则

- `from` / `to` / `cc` / `bcc` 都是 `{ email, name? }` 对象。`reply_to` 只支持**单个**对象，有多个时本站取第一个。
- `text` 和 `html` 至少一个非空，不然适配器直接抛不可重试错误。
- 附件结构 `{ content(base64), filename, type(MIME), disposition, content_id? }`；带 `content_id` 的按内联处理。
- 幂等：Mailtrap **不支持** `Idempotency-Key`。网络超时后的重试可能造成重复投递；本地照样按 `send/{mailboxId}/{uuid}` 记账，只是不发这个字段给服务商。
- 响应是 `{ success, message_ids: [...] }`，**每个收件人一个 ID**。本站只保存第一个 ID（跟 Resend 单 ID 语义一致），所以多收件人时其余几个收件人的投递状态不会回写。
- 沙箱（Sandbox）是测试产品，走 `sandbox.api.mailtrap.io`，本站不接；这里用 Live Sending。

## 5. 收件流程

1. 验签，解析 `events[]`，把 `inbound.message_received` 归一成 `kind: 'inbound'`。
2. **事件里没有收件人**，只有 `inbox_id` / `message_id` / `from` / `timestamp`。`to`、主题、正文都要回查。
3. 消息 ID 编码成 `inboxId:messageId`。取件接口 `/api/inbound/inboxes/{inbox_id}/messages/{id}` 必须带 inbox，而库里只存一个字符串。
4. `ingestInbound` 发现 `to` 为空时**先回查正文再路由**，用 `getInbound` 返回的 `to`。这是 Mailtrap 的通用路径，别的服务商不受影响。
5. 正文取 `html_body` / `text_body`。头由 `headers`（已小写）加上 `rfc_message_id` / `in_reply_to` / `references` / `reply_to` 补齐，用于线程归并。
6. 附件只存元数据：`attachment_id` / `filename` / `content_type` / `size`。`download_url` 是 1 小时有效的 S3 签名链接，不入库。

发信事件映射：

| Mailtrap 事件                    | 本地 `message.status`       |
| -------------------------------- | --------------------------- |
| `delivery`                       | `delivered`                 |
| `bounce`                         | `bounced`                   |
| `soft bounce`                    | `sent`（Mailtrap 仍会重试） |
| `spam`                           | `complained`                |
| `suspension`                     | `failed`                    |
| `reject`                         | `failed`                    |
| `open` / `click` / `unsubscribe` | 记 `ignored`                |

## 6. 已知限制

| 限制                    | 说明                                                               |
| ----------------------- | ------------------------------------------------------------------ |
| 入站 Webhook 不带收件人 | 每封入站信多一次 API 回查（正文本来也要拉，实际不增加往返）        |
| 批量事件                | 一次请求最多 500 条，`provider.verifyWebhook` 返回数组，逐条去重   |
| 域名只能挂一个收件箱    | catch-all 覆盖该域全部地址；需要多域就一个域一个 inbox             |
| 无幂等键                | 发信超时重试可能重复投递                                           |
| 多收件人只跟踪首个 ID   | Mailtrap 每人一个 `message_id`，其它收件人的状态事件不会命中       |
| 合规审核                | DNS 通过后仍需 Mailtrap 审核到 `compliant`，否则本地保持 `pending` |
| 域名「验证」只是刷新    | Mailtrap 没有独立的 verify 接口                                    |

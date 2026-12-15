# Cloudflare Email Routing 接入

## 1. 边界

Cloudflare Email Routing 只提供**收件**，适配器代码在 `src/server/providers/cloudflare.ts`，Worker 代码生成器在 `src/server/providers/cloudflare-worker.ts`：

- **只收不发**：没有发信 API，能力为 `{ send: false, receive: true, domainApi: false, webhook: true }`；域名不能用于发件，域名的「发送邮件」开关也会隐藏。
- **不需要 API Key**：`provider_config.api_key_enc` 仍保留（存空串密文），表单里不显示 API Key / Account ID / API Base URL。
- **没有域名 API**：Cloudflare 侧在控制台完成 Email Routing onboarding 与路由规则；asms2 的域名由管理员手动添加，再手动「标记已验证」并开启收件。
- **由 Worker 主动推送**：Cloudflare 没有可直接填 URL 的收件 Webhook。管理后台生成一段 Worker 代码，管理员部署到 Cloudflare Workers，Worker 的 `email()` handler 把原始 MIME POST 回 `POST /api/webhooks/cloudflare/<endpointId>`。
- **服务端解析 MIME**：Worker 代码不依赖 npm 包，只负责读取 `message.raw`、做 HMAC 签名并 POST；服务端用 `postal-mime` 解析正文、头和附件。

适用于已经把域名交给 Cloudflare DNS、希望用 Cloudflare Email Routing 免费收件的部署。域名已有其它 MX（Google Workspace / M365 等）时不要直接 onboarding，换独立子域。

## 2. 接入步骤

### 2.1 创建服务商

「管理后台 → 发信服务 → 添加服务商」选择 **Cloudflare Email Routing**。不需要 API Key，保存后状态为 `active`，能力只有「收件」。

### 2.2 生成 Worker 代码

添加完成会自动打开 Worker 弹窗；之后也可以在服务商卡片上点「生成 Worker 代码」重新打开。弹窗做两件事：

1. 选中一个已有的收件 Webhook 端点；没有端点时先填写端点名称和签名密钥，创建一个。
2. 生成该端点专属的 Worker 代码（代码里内嵌回调地址，如 `https://<站点>/api/webhooks/cloudflare/<endpointId>`）。

注意：

- 生成代码要求「站点信息」里配置了 **站点 URL**（未配置时回退 `BETTER_AUTH_URL`），否则会提示先配置。
- **签名密钥不会写进代码，服务端也不会回显**。如果是新建端点时刚生成的随机密钥，它只在这一个弹窗会话里可见，请立即复制并配置到 Cloudflare Worker 的 Secret。已有端点忘记密钥时，到「收件 Webhook」编辑端点重新设置。
- 端点可以多于一个，弹窗里可切换；每个端点对应不同代码中的回调地址，但都使用同一个环境变量名 `ASMS_WEBHOOK_SECRET`（各自的值是各自端点的签名密钥）。

### 2.3 部署 Worker

Cloudflare 控制台 → Workers & Pages → 新建 Worker，粘贴上一步的代码并部署。然后配置 Secret：

- Dashboard：Worker → Settings → Variables and Secrets → 添加 Secret，名称 `ASMS_WEBHOOK_SECRET`，值填 asms2 该端点的签名密钥。
- 或命令行：`wrangler secret put ASMS_WEBHOOK_SECRET`。

生成代码顶部的常量与可选变量：

| 名称                  | 说明                                                                        |
| --------------------- | --------------------------------------------------------------------------- |
| `DEFAULT_WEBHOOK_URL` | 生成时内嵌的回调地址；除非站点域名变化，不需要改                            |
| `ASMS_WEBHOOK_SECRET` | **必填 Secret**，与 asms2 Webhook 端点签名密钥完全一致（原文，不做 base64） |
| `ASMS_WEBHOOK_URL`    | 可选普通变量，设置后覆盖内嵌地址（例如切换了站点域名）                      |

Worker 的行为：

- `message.rawSize` 超过 **3.5MB**（约 `3_500_000` 字节）时直接 `setReject`，因为原始邮件要 base64 后放进本站 5MB Webhook 请求体；超过时重试也不会成功。
- 正常读取 `message.raw`，构造 JSON `{ version: 1, from, to, raw }`（`raw` 为 base64），用 HMAC-SHA256 签名后 POST 到本站。
- 本站返回非 2xx 时 Worker 抛出异常，Cloudflare 会给发件方临时失败并等待重试；本站返回 2xx（包括收件人不存在被记为 `unrouted`）则视为完成。
- 不需要 `postal-mime`、`mimetext` 等 npm 包，也没有 `nodejs_compat` 要求。

### 2.4 配置 Cloudflare Email Routing

1. Cloudflare 控制台 → **Compute → Email Service → Email Routing**。
2. **Onboard Domain**：选择要收件的域名，按提示发布 Cloudflare 添加的 MX、SPF、DKIM 记录（域名必须在 Cloudflare DNS 下）。
3. **Routing Rules**：
   - 整个域名都转给 Worker：启用 **Catch-all rule**，Action 选 **Send to a Worker**，选择 2.3 部署的 Worker。
   - 或为指定地址/地址模式建规则，Action 同样选 **Send to a Worker**。
4. 如果域名已有其它 MX，onboarding 会报 `2008 Non-Cloudflare MX records exist`；换一个独立子域（如 `mail.example.com`）重新 onboarding。

也可以在 wrangler 配置里用顶层 `addresses`（Wrangler 4.113.0+）声明路由规则，例如 `["*@mail.example.com"]`；新版本会按 `addresses` 管理对应规则。

### 2.5 在本站绑定域名

「管理后台 → 域名管理」添加域名，服务商选 Cloudflare Email Routing。由于该服务商没有域名 API：

1. 域名保存后状态为 `pending`，不会自动拉取 DNS 记录。
2. 在域名卡片上点「标记已验证」，展开卡片后开启「接收邮件」。
3. 发件开关不会出现（该服务商不支持发信）。

域名必须和 Cloudflare 侧 Worker 收到的域名一致；一封来信按 `to` 地址反查本站邮箱，反查不到时写入 `unrouted_message`。

### 2.6 验证闭环

1. 用外部邮箱给本站某个邮箱地址发一封信（例如 `hello@mail.example.com`）。
2. Cloudflare 侧 Email Routing 的 Activity 里能看到该邮件被路由到 Worker。
3. 本站「系统日志 → Webhook」能看到 `cloudflare` 事件；`/mail` 里出现来信。
4. 如果 Worker 日志报 `asms2 webhook returned HTTP 401`，检查 Cloudflare 的 `ASMS_WEBHOOK_SECRET` 与 asms2 端点签名密钥是否完全一致；报 404 检查端点是否已删除/停用、URL 是否为当前站点。

## 3. 验签与去重

Worker 与本站之间使用 Standard Webhooks 头：

- `webhook-id`：事件 ID。Worker 优先取邮件的 `Message-ID`，缺失时生成随机 UUID。
- `webhook-timestamp`：秒级时间戳。
- `webhook-signature`：`v1,<base64>`，签名串为 `${webhook-id}.${webhook-timestamp}.${rawBody}`，HMAC-SHA256，密钥是端点签名密钥**原文**。

本站校验时间窗 ±5 分钟；缺头、时间戳非法、签名不匹配都返回 **401**，不写 `webhook_event` 表。`verifyWebhook` 因为要解析 MIME，是异步的。

去重分两层：

- Webhook 事件按 `(endpointId, providerEventId)` 去重，`providerEventId` 即 `webhook-id`。
- 邮件按 `(providerConfigId, providerMessageId)` 幂等；`providerMessageId` 取解析后的 `Message-ID`，缺失时用「信封 from/to + 主题 + 日期 + 正文/附件摘要」的 SHA-256 稳定哈希。Cloudflare 对同一封多收件人邮件会按信封收件人分别调用 Worker，这一步按同一 `Message-ID` 合并，和本站「一封邮件命中多个本站地址时只投第一个」的规则一致。

> 已知限制：如果发件方复用同一个 `Message-ID` 发送不同内容，本站会按重复邮件丢弃后一封。这是 Cloudflare 没有独立服务商邮件 ID 带来的取舍。

## 4. 收件流程与载荷

Worker 请求体：

```json
{
  "version": 1,
  "from": "sender@example.com",
  "to": "hello@mail.example.com",
  "raw": "<base64 原始 MIME>"
}
```

适配器验签后解析：

- `html` / `text`：来自 MIME 正文；入库前仍由 `sanitizeEmailHtml()` 净化。
- `headers`：统一为小写键的对象，重复头用 `, ` 合并。
- `attachments`：每个附件带 `inlineBase64`（原始大小、文件名、MIME、`contentId`），入库时保存元数据，开启附件存储后转存到 S3；附件元数据最多取前 100 个。
- 路由收件人：信封 `From`/`To`（`message.from` / `message.to`）加上 MIME `To`/`Cc` 里的地址，按顺序去重；`Cc` / `Bcc` 单独写入邮件字段。

请求体大小上限沿用本站 Webhook 的 `MAX_BODY_CHARS = 5_000_000`；Worker 已用 3.5MB 原始大小上限保证 base64 后仍装得下。Cloudflare 自身的入站邮件上限（25MiB）在本站不会触及。

## 5. 已知限制

- 只收件，不能发信，也没有域名 API。
- 3.5MB 以上的原始邮件会被 Worker 直接拒收（不会入库）。
- Worker 代码对应具体 Webhook 端点 URL；删除端点或更换站点域名后需要重新生成并部署代码，或设置 `ASMS_WEBHOOK_URL`。
- 没有 Cloudflare 侧的送达状态事件，因此不会回写 `message.status`（本服务商本来也不发信）。
- 修改 `Message-ID` 相同但内容不同的发件行为会被去重（见上）。

## 6. 排查

| 现象                   | 排查                                                                                               |
| ---------------------- | -------------------------------------------------------------------------------------------------- |
| Webhook 返回 401       | 端点签名密钥与 Worker 的 `ASMS_WEBHOOK_SECRET` 不一致；到「收件 Webhook」重设后同步 Cloudflare     |
| Webhook 返回 404       | 端点被删除/停用，或 Worker 里是旧域名/旧端点 URL；重新生成代码或设置 `ASMS_WEBHOOK_URL`            |
| 邮件被 Cloudflare 拒收 | Worker 日志显示 `Message too large for asms2`；发件邮件超过 3.5MB                                  |
| 收件成功但找不到邮箱   | 域名是否绑定了该服务商且「接收邮件」已开启；域名状态是否为已验证；`unrouted_message` 里查原因      |
| 第一次来信没到         | Cloudflare 侧 Routing Rule 的 Action 是否为「Send to a Worker」、Catch-all 是否启用；MX 是否已生效 |
| 同一封邮件被记两次     | 检查发件方是否带不同 `Message-ID`；本站对带相同 `Message-ID` 的邮件会去重                          |

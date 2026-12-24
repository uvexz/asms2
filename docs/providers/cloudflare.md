# Cloudflare Email Routing 接入

## 1. 边界

Cloudflare Email Routing 只做**收件**。适配器在 `src/server/providers/cloudflare.ts`，Worker 代码生成器在 `src/server/providers/cloudflare-worker.ts`：

- **只收不发**：没有发信 API，能力是 `{ send: false, receive: true, domainApi: false, webhook: true }`。域名不能用来发件，域名的「发送邮件」开关也会藏起来。
- **不需要 API Key**：`provider_config.api_key_enc` 还留着（存空串密文），表单里不显示 API Key / Account ID / API Base URL。
- **没有域名 API**：Email Routing 的 onboarding 和路由规则都在 Cloudflare 控制台做；asms2 这边的域名要管理员手动添加，再手动「标记已验证」、开收件。
- **由 Worker 主动推送**：Cloudflare 没有能直接填 URL 的收件 Webhook。管理后台生成一段 Worker 代码，管理员部署到 Cloudflare Workers 上，Worker 的 `email()` handler 把原始 MIME POST 到 `POST /api/webhooks/cloudflare/<endpointId>`。
- **服务端解析 MIME**：Worker 代码不依赖 npm 包，只读 `message.raw`、做 HMAC 签名再 POST；服务端用 `postal-mime` 解析正文、头和附件。

这个服务商适合域名 DNS 已经在 Cloudflare、想用 Email Routing 免费收件的部署。域名已经有其它 MX（Google Workspace / M365 等）的话别直接 onboarding，换独立子域。

## 2. 接入步骤

### 2.1 创建服务商

「管理后台 → 发信服务 → 添加服务商」选 **Cloudflare Email Routing**。不用 API Key，保存后就是 `active`，能力只有「收件」。

### 2.2 生成 Worker 代码

添加完会自动弹出 Worker 弹窗；之后在服务商卡片上点「生成 Worker 代码」也可以重新打开。弹窗做两件事：

1. 选一个已有的收件 Webhook 端点。没有端点时先填端点名称和签名密钥，顺手建一个。
2. 生成这个端点专属的 Worker 代码，代码里内嵌回调地址，比如 `https://<站点>/api/webhooks/cloudflare/<endpointId>`。

注意几点：

- 生成代码前，「站点信息」里得配好 **站点 URL**（没配就回退 `BETTER_AUTH_URL`），否则会提示先配置。
- **签名密钥不会写进代码，服务端也不回显**。如果是新建端点时刚生成的随机密钥，只在这一次弹窗会话里显示，马上复制并配到 Cloudflare Worker 的 Secret。已有端点忘了密钥，去「收件 Webhook」编辑端点重设。
- 可以有多个端点，弹窗里切换。每个端点对应各自代码里的回调地址，但环境变量名都用 `ASMS_WEBHOOK_SECRET`，值填各自端点的签名密钥。

### 2.3 部署 Worker

Cloudflare 控制台 → Workers & Pages → 新建 Worker，把上一步的代码贴进去部署。然后配 Secret：

- Dashboard：Worker → Settings → Variables and Secrets → 添加 Secret，名称 `ASMS_WEBHOOK_SECRET`，值填 asms2 对应端点的签名密钥。
- 或者命令行：`wrangler secret put ASMS_WEBHOOK_SECRET`。

代码顶部的常量和可选变量：

| 名称                  | 说明                                                                        |
| --------------------- | --------------------------------------------------------------------------- |
| `DEFAULT_WEBHOOK_URL` | 生成时内嵌的回调地址；除非站点域名变化，不需要改                            |
| `ASMS_WEBHOOK_SECRET` | **必填 Secret**，与 asms2 Webhook 端点签名密钥完全一致（原文，不做 base64） |
| `ASMS_WEBHOOK_URL`    | 可选普通变量，设置后覆盖内嵌地址（例如切换了站点域名）                      |

Worker 的行为：

- `message.rawSize` 超过 **3.5MB**（约 `3_500_000` 字节）就直接 `setReject`。原因是原始邮件 base64 后要放进本站 5MB 的 Webhook 请求体，超了这个尺寸重试也没用。
- 正常情况读 `message.raw`，拼出 JSON `{ version: 1, from, to, raw }`（`raw` 是 base64），用 HMAC-SHA256 签名后 POST 到本站。
- 本站返回非 2xx，Worker 抛异常，Cloudflare 会给发件方一个临时失败并等待重试；本站回 2xx（包括收件人不存在、被记为 `unrouted`）就算完成。
- 不需要 `postal-mime`、`mimetext` 这些 npm 包，也不要求 `nodejs_compat`。

### 2.4 配置 Cloudflare Email Routing

1. Cloudflare 控制台 → **Compute → Email Service → Email Routing**。
2. **Onboard Domain**：选要收件的域名，按提示发布 Cloudflare 加的那些 MX、SPF、DKIM 记录。域名必须在 Cloudflare DNS 下。
3. **Routing Rules**：
   - 整个域名都转给 Worker：启用 **Catch-all rule**，Action 选 **Send to a Worker**，选 2.3 部署的 Worker。
   - 或者给指定地址 / 地址模式建规则，Action 同样选 **Send to a Worker**。
4. 域名如果已经有其它 MX，onboarding 会报 `2008 Non-Cloudflare MX records exist`。换独立子域（比如 `mail.example.com`）重新 onboarding。

也可以在 wrangler 配置里用顶层 `addresses`（Wrangler 4.113.0+）声明路由规则，例如 `["*@mail.example.com"]`；新版本会按 `addresses` 管理对应规则。

### 2.5 在本站绑定域名

「管理后台 → 域名管理」添加域名，服务商选 Cloudflare Email Routing。这个服务商没有域名 API，后面几步都得手动来：

1. 域名保存后是 `pending`，不会自动拉 DNS 记录。
2. 在域名卡片上点「标记已验证」，展开卡片后打开「接收邮件」。
3. 发件开关不会出现，因为这个服务商不支持发信。

域名必须和 Cloudflare 侧 Worker 收到的域名一致。一封来信按 `to` 地址反查本站邮箱，查不到就写进 `unrouted_message`。

### 2.6 验证闭环

1. 用外部邮箱给本站某个邮箱发封信，比如 `hello@mail.example.com`。
2. Cloudflare 侧 Email Routing 的 Activity 里能看到这封信被路由到了 Worker。
3. 本站「系统日志 → Webhook」里能看到 `cloudflare` 事件；`/mail` 里出现来信。
4. Worker 日志报 `asms2 webhook returned HTTP 401`，就检查 Cloudflare 的 `ASMS_WEBHOOK_SECRET` 和 asms2 端点签名密钥是不是完全一致；报 404 就查端点是不是删了/停用了，URL 是不是当前站点。

## 3. 验签与去重

Worker 和本站之间走 Standard Webhooks 头：

- `webhook-id`：事件 ID。Worker 优先拿邮件的 `Message-ID`，没有就生成一个随机 UUID。
- `webhook-timestamp`：秒级时间戳。
- `webhook-signature`：`v1,<base64>`，签名串为 `${webhook-id}.${webhook-timestamp}.${rawBody}`，HMAC-SHA256，密钥是端点签名密钥**原文**。

本站校验时间窗 ±5 分钟。缺头、时间戳非法、签名不匹配都返回 **401**，不写 `webhook_event` 表。`verifyWebhook` 要解析 MIME，所以是异步的。

去重分两层：

- Webhook 事件按 `(endpointId, providerEventId)` 去重，`providerEventId` 就是 `webhook-id`。
- 邮件按 `(providerConfigId, providerMessageId)` 幂等。`providerMessageId` 取解析后的 `Message-ID`，没有就用「信封 from/to + 主题 + 日期 + 正文/附件摘要」的 SHA-256 稳定哈希。Cloudflare 对同一封多收件人邮件会按信封收件人分别调 Worker，而 Worker 的 `webhook-id` 优先取 `Message-ID`：第二个及后续同 `Message-ID` 的投递会在 webhook_event 层作为重复事件跳过（第一层就合并），只投第一个可投递的本站地址，跟本站「一封邮件命中多个本站地址时只投第一个」的规则一致。注意由此带来的细节：如果第二个信封收件人是 BCC（不在 MIME `To`/`Cc` 头里），它的地址不会出现在已投递邮件的 `to_json` 中。

> 已知限制：发件方如果复用同一个 `Message-ID` 发不同内容，本站会当成重复邮件把后一封丢掉。这是 Cloudflare 没有独立服务商邮件 ID 的代价。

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

- `html` / `text`：来自 MIME 正文；入库前照样过 `sanitizeEmailHtml()`。
- `headers`：统一成小写键的对象，重复头用 `, ` 合并。
- `attachments`：每个附件带 `inlineBase64`（原始大小、文件名、MIME、`contentId`）。入库时先存元数据，开了附件存储后转存到 S3；附件元数据最多取前 100 个。
- 路由收件人（`to`）：信封收件人（`message.to`）加上 MIME `To` 里的地址，按顺序去重；发件人 `from` 取 MIME `From`（没有时回退信封 `message.from`）。MIME `Cc` 单独写进 `cc`，`Bcc` 写进 `bcc`——CC 地址不会混入 `to` / `to_json` 里重复展示成直接收件人。

请求体大小上限沿用本站 Webhook 的 `MAX_BODY_CHARS = 5_000_000`。Worker 已经用 3.5MB 的原始大小上限保证 base64 之后还装得下。Cloudflare 自己 25MiB 的入站邮件上限在本站碰不到。

## 5. 已知限制

- 只收件，不能发信，也没有域名 API。
- 超过 3.5MB 的原始邮件会被 Worker 直接拒收，不会入库。
- Worker 代码跟具体 Webhook 端点 URL 绑在一起。删了端点或者换了站点域名，要重新生成并部署代码，或者设 `ASMS_WEBHOOK_URL`。
- Cloudflare 侧没有送达状态事件，所以不会回写 `message.status`——这个服务商本来也不发信。
- `Message-ID` 相同但内容不同的发件会被去重（见上）。

## 6. 排查

| 现象                   | 排查                                                                                               |
| ---------------------- | -------------------------------------------------------------------------------------------------- |
| Webhook 返回 401       | 端点签名密钥与 Worker 的 `ASMS_WEBHOOK_SECRET` 不一致；到「收件 Webhook」重设后同步 Cloudflare     |
| Webhook 返回 404       | 端点被删除/停用，或 Worker 里是旧域名/旧端点 URL；重新生成代码或设置 `ASMS_WEBHOOK_URL`            |
| 邮件被 Cloudflare 拒收 | Worker 日志显示 `Message too large for asms2`；发件邮件超过 3.5MB                                  |
| 收件成功但找不到邮箱   | 域名是否绑定了该服务商且「接收邮件」已开启；域名状态是否为已验证；`unrouted_message` 里查原因      |
| 第一次来信没到         | Cloudflare 侧 Routing Rule 的 Action 是否为「Send to a Worker」、Catch-all 是否启用；MX 是否已生效 |
| 同一封邮件被记两次     | 检查发件方是否带不同 `Message-ID`；本站对带相同 `Message-ID` 的邮件会去重                          |

/**
 * Cloudflare Email Routing 的 Worker 代码生成器。
 *
 * Worker 只做一件事：把 Cloudflare Email Routing 收到的原始邮件转发到本站
 * Webhook。MIME 解析放在本站服务端，生成的代码不依赖 npm 包，管理员可以直接
 * 粘贴到 Cloudflare 控制台的编辑器，也可以用 wrangler 部署。
 *
 * 签名密钥不写进代码：Worker 从环境变量 ASMS_WEBHOOK_SECRET 读取，管理员在
 * 创建本站 Webhook 端点时填写的同一个值配置到 Cloudflare 即可。
 */

/** Worker 读取 Webhook 签名密钥的环境变量名 */
export const CLOUDFLARE_WORKER_SECRET_ENV = 'ASMS_WEBHOOK_SECRET'

/**
 * 原始邮件大小上限（字节）。
 *
 * 原始邮件以 base64 放进 JSON 请求体，3.5MB 经 base64 后约 4.67MB，仍在本站
 * Webhook 5MB 请求体上限内。超过的邮件由 Worker 直接 setReject，避免服务端
 * 反复收到 413 后让发件方重试。
 */
export const CLOUDFLARE_WORKER_MAX_RAW_BYTES = 3_500_000

export function buildCloudflareWorkerCode(webhookUrl: string): string {
  return `/**
 * asms2 Cloudflare Email Routing bridge.
 *
 * Deploy this Worker, then add a Worker Secret named ASMS_WEBHOOK_SECRET whose
 * value is the signing secret of the asms2 webhook endpoint used below.
 * Optionally set ASMS_WEBHOOK_URL to override the embedded endpoint URL.
 */
const DEFAULT_WEBHOOK_URL = ${JSON.stringify(webhookUrl)};
const MAX_RAW_BYTES = ${CLOUDFLARE_WORKER_MAX_RAW_BYTES};

const encoder = new TextEncoder();

function toBase64(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(
      ...bytes.subarray(offset, offset + 0x8000),
    );
  }
  return btoa(binary);
}

async function sign(secret, value) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(value),
  );
  return toBase64(new Uint8Array(signature));
}

export default {
  async email(message, env) {
    if (message.rawSize > MAX_RAW_BYTES) {
      message.setReject("Message too large for asms2");
      return;
    }

    const secret = env.ASMS_WEBHOOK_SECRET;
    if (!secret) {
      throw new Error("ASMS_WEBHOOK_SECRET is not configured");
    }

    const webhookUrl = env.ASMS_WEBHOOK_URL || DEFAULT_WEBHOOK_URL;
    const raw = new Uint8Array(await new Response(message.raw).arrayBuffer());
    const body = JSON.stringify({
      version: 1,
      from: message.from,
      to: message.to,
      raw: toBase64(raw),
    });

    const headerId = (message.headers.get("message-id") || "")
      .replace(/[^\\x21-\\x7e]+/g, "")
      .slice(0, 200);
    const webhookId = headerId || crypto.randomUUID();
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = await sign(
      secret,
      webhookId + "." + timestamp + "." + body,
    );

    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "webhook-id": webhookId,
        "webhook-timestamp": timestamp,
        "webhook-signature": "v1," + signature,
      },
      body,
    });

    if (!response.ok) {
      // Throw on non-2xx so Cloudflare returns a temporary failure and the
      // sending mail server retries instead of dropping the message.
      throw new Error(
        "asms2 webhook returned HTTP " + response.status,
      );
    }
  },
};
`
}

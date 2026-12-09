import { createHash, createHmac } from 'node:crypto'

/**
 * 最小可用的 S3 SigV4 实现：PUT / DELETE / 预签名 GET。
 * 不引 @aws-sdk（体积大、Serverless 冷启动慢），兼容 AWS S3、R2、MinIO、OSS S3 兼容模式。
 */
export interface S3Settings {
  endpoint: string
  region: string
  bucket: string
  accessKeyId: string
  secretAccessKey: string
  /** true: https://endpoint/bucket/key；false: https://bucket.endpoint/key */
  forcePathStyle: boolean
}

const sha256Hex = (data: string | Uint8Array) =>
  createHash('sha256').update(data).digest('hex')
const hmac = (key: string | Buffer, data: string) =>
  createHmac('sha256', key).update(data).digest()

/** RFC 3986 编码；对象键里的 / 保留 */
export function uriEncode(value: string, encodeSlash = true): string {
  const out = encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase(),
  )
  return encodeSlash ? out : out.replace(/%2F/g, '/')
}

function amzDates(now: Date) {
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
  return { amzDate, day: amzDate.slice(0, 8) }
}

function objectLocation(s: S3Settings, key: string) {
  const base = new URL(s.endpoint)
  const keyPath = '/' + uriEncode(key, false)
  if (s.forcePathStyle) {
    return {
      host: base.host,
      path: `/${uriEncode(s.bucket)}${keyPath}`,
      origin: `${base.protocol}//${base.host}`,
    }
  }
  const host = `${s.bucket}.${base.host}`
  return { host, path: keyPath, origin: `${base.protocol}//${host}` }
}

function signature(s: S3Settings, day: string, stringToSign: string) {
  const key = hmac(
    hmac(hmac(hmac(`AWS4${s.secretAccessKey}`, day), s.region), 's3'),
    'aws4_request',
  )
  return createHmac('sha256', key).update(stringToSign).digest('hex')
}

export function presignGet(
  s: S3Settings,
  key: string,
  options: {
    expiresIn: number
    now?: Date
    query?: Record<string, string>
  },
): string {
  const { host, path, origin } = objectLocation(s, key)
  const { amzDate, day } = amzDates(options.now ?? new Date())
  const scope = `${day}/${s.region}/s3/aws4_request`
  const params: Record<string, string> = {
    ...options.query,
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${s.accessKeyId}/${scope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(options.expiresIn),
    'X-Amz-SignedHeaders': 'host',
  }
  const qs = Object.keys(params)
    .sort()
    .map((k) => `${uriEncode(k)}=${uriEncode(params[k] ?? '')}`)
    .join('&')
  const canonical = [
    'GET',
    path,
    qs,
    `host:${host}\n`,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n')
  const toSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    scope,
    sha256Hex(canonical),
  ].join('\n')
  return `${origin}${path}?${qs}&X-Amz-Signature=${signature(s, day, toSign)}`
}

async function s3Request(
  s: S3Settings,
  method: 'PUT' | 'DELETE',
  key: string,
  options: { body?: Uint8Array; contentType?: string } = {},
): Promise<void> {
  const { host, path, origin } = objectLocation(s, key)
  const { amzDate, day } = amzDates(new Date())
  const scope = `${day}/${s.region}/s3/aws4_request`
  const payloadHash = sha256Hex(options.body ?? '')
  const headers: Record<string, string> = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    ...(options.contentType ? { 'content-type': options.contentType } : {}),
  }
  const names = Object.keys(headers).sort()
  const canonical = [
    method,
    path,
    '',
    names.map((n) => `${n}:${(headers[n] ?? '').trim()}`).join('\n') + '\n',
    names.join(';'),
    payloadHash,
  ].join('\n')
  const toSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    scope,
    sha256Hex(canonical),
  ].join('\n')
  const authorization = `AWS4-HMAC-SHA256 Credential=${s.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature(s, day, toSign)}`

  const sendHeaders: Record<string, string> = { ...headers, authorization }
  delete sendHeaders.host // fetch 自己按 URL 设置 Host

  const response = await fetch(`${origin}${path}`, {
    method,
    headers: sendHeaders,
    body: options.body as unknown as BodyInit | undefined,
    signal: AbortSignal.timeout(30_000),
  })
  if (!response.ok) {
    const text = await response.text().catch(() => '')
    throw new Error(
      `S3 ${method} 返回 HTTP ${response.status}${text ? `：${text.slice(0, 200)}` : ''}`,
    )
  }
}

export function putObject(
  s: S3Settings,
  key: string,
  body: Uint8Array,
  contentType: string,
) {
  return s3Request(s, 'PUT', key, { body, contentType })
}

export function deleteObject(s: S3Settings, key: string) {
  return s3Request(s, 'DELETE', key)
}

/** 写入→预签名读取→删除，一次走完，用于后台「测试连接」与开启前校验 */
export async function probeStorage(s: S3Settings, prefix: string) {
  const started = Date.now()
  const key = `${prefix}.asms2-probe-${started}`
  const body = new TextEncoder().encode('asms2 storage probe')
  await putObject(s, key, body, 'text/plain')
  try {
    const response = await fetch(presignGet(s, key, { expiresIn: 60 }), {
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) {
      throw new Error(`预签名读取返回 HTTP ${response.status}`)
    }
  } finally {
    await deleteObject(s, key).catch(() => undefined)
  }
  return { latencyMs: Date.now() - started }
}

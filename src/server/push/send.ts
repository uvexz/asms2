import pushoo from 'pushoo'

import type { PushChannelId } from '#/lib/push-channels'
import { assertPublicHttpUrl } from './catalog'

const PUSH_TIMEOUT_MS = 10_000

export interface PushPayload {
  title: string
  content: string
}

export type PushSendResult = { ok: true } | { ok: false; error: string }

function errorMessage(value: unknown): string {
  if (value instanceof Error) return value.message || '推送失败'
  if (typeof value === 'string' && value.trim()) return value.trim()
  return '推送服务返回错误'
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : null
}

/**
 * 归一 pushoo 的返回结果。
 *
 * pushoo 在 HTTP 非 2xx 时返回 `{ error: Error }`；但不少平台业务失败仍是
 * HTTP 200，只在响应体里带 errcode/code，所以按通道识别这些字段。
 * 返回 null 表示成功，否则返回可展示的错误信息。
 */
export function classifyPushResult(
  channel: PushChannelId,
  raw: unknown,
): string | null {
  const record = asRecord(raw)
  if (record && record.error !== undefined && record.error !== null) {
    return errorMessage(record.error)
  }

  switch (channel) {
    case 'dingtalk':
    case 'wecom':
    case 'wecombot': {
      // 企业微信取 access_token 失败时 pushoo 会吞掉异常返回 {}，这里按失败处理
      if (!record) return '推送服务未返回结果'
      if (typeof record.errcode !== 'number') return '推送服务未返回状态'
      if (record.errcode !== 0) {
        return typeof record.errmsg === 'string' && record.errmsg
          ? record.errmsg
          : `errcode ${record.errcode}`
      }
      return null
    }
    case 'feishu':
    case 'lark': {
      if (!record) return '推送服务未返回结果'
      if (typeof record.code === 'number') {
        if (record.code !== 0) {
          return typeof record.msg === 'string' && record.msg
            ? record.msg
            : `code ${record.code}`
        }
        return null
      }
      if (typeof record.StatusCode === 'number') {
        if (record.StatusCode !== 0) {
          return typeof record.StatusMessage === 'string' &&
            record.StatusMessage
            ? record.StatusMessage
            : `StatusCode ${record.StatusCode}`
        }
        return null
      }
      return '推送服务未返回状态'
    }
    case 'serverchan': {
      if (!record) return '推送服务未返回结果'
      if (typeof record.code !== 'number') return '推送服务未返回状态'
      if (record.code !== 0) {
        const message = record.message ?? record.msg
        return typeof message === 'string' && message
          ? message
          : `code ${record.code}`
      }
      return null
    }
    case 'pushplus': {
      if (!record) return '推送服务未返回结果'
      if (typeof record.code !== 'number') return '推送服务未返回状态'
      if (record.code !== 200) {
        return typeof record.msg === 'string' && record.msg
          ? record.msg
          : `code ${record.code}`
      }
      return null
    }
    case 'bark': {
      if (!record) return '推送服务未返回结果'
      if (typeof record.code !== 'number') return '推送服务未返回状态'
      if (record.code !== 200) {
        return typeof record.message === 'string' && record.message
          ? record.message
          : `code ${record.code}`
      }
      return null
    }
    case 'wxpusher': {
      if (!record) return '推送服务未返回结果'
      if (typeof record.code !== 'number') return '推送服务未返回状态'
      if (record.code !== 1000) {
        return typeof record.msg === 'string' && record.msg
          ? record.msg
          : `code ${record.code}`
      }
      return null
    }
    case 'pushdeer': {
      if (!record) return '推送服务未返回结果'
      if (typeof record.code !== 'number') return '推送服务未返回状态'
      if (record.code !== 0) {
        const message = record.error ?? record.content
        return typeof message === 'string' && message
          ? message
          : `code ${record.code}`
      }
      return null
    }
    case 'qmsg':
    case 'igot': {
      if (!record) return null
      if (record.success === false) {
        return typeof record.msg === 'string' && record.msg
          ? record.msg
          : '推送服务返回失败'
      }
      if (
        typeof record.code === 'number' &&
        record.code !== 0 &&
        record.code !== 200
      ) {
        const message = record.msg ?? record.message
        return typeof message === 'string' && message
          ? message
          : `code ${record.code}`
      }
      return null
    }
    default: {
      if (record && record.success === false) {
        return typeof record.msg === 'string' && record.msg
          ? record.msg
          : '推送服务返回失败'
      }
      if (record && record.ok === false) {
        const message = record.description ?? record.msg
        return typeof message === 'string' && message
          ? message
          : '推送服务返回失败'
      }
      return null
    }
  }
}

/**
 * 自定义 Webhook 不走 pushoo 包装层，直接用原生 fetch：
 * 1. 发送前再校验一次 URL（防御历史遗留或绕过保存入口写入的内网地址）；
 * 2. `redirect: 'error'` 禁止跟随 301/302 跳转到内网地址（pushoo 默认跟随重定向）；
 * 3. AbortController 真正中断底层连接，而非旧 `withTimeout` 只在 Promise 层 reject、后台请求继续跑。
 * 请求体保持 pushoo webhook 兼容格式：JSON `{ title?, content }`。
 */
async function sendWebhookFetch(
  token: string,
  payload: PushPayload,
): Promise<PushSendResult> {
  const url = assertPublicHttpUrl(token).toString()
  const controller = new AbortController()
  const timer = setTimeout(
    () => controller.abort(new Error('推送请求超时')),
    PUSH_TIMEOUT_MS,
  )
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(payload.title ? { title: payload.title } : {}),
        content: payload.content,
      }),
      redirect: 'error',
      signal: controller.signal,
    })
    if (!response.ok) {
      // 消费并丢弃响应体，释放底层连接资源
      await response.body?.cancel().catch(() => undefined)
      return { ok: false, error: `Webhook 返回 HTTP ${response.status}` }
    }
    const text = (await response.text()).slice(0, 65_536)
    let raw: unknown = text
    try {
      raw = text ? JSON.parse(text) : text
    } catch {
      // 非 JSON 响应当纯文本处理，与 pushoo 一致
    }
    const failure = classifyPushResult('webhook', raw)
    return failure ? { ok: false, error: failure } : { ok: true }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 发送一条推送。任何异常都收敛为 `{ ok: false, error }`，
 * 由调用方决定是记 lastError 还是返回给用户。
 */
export async function sendPush(
  channel: PushChannelId,
  token: string,
  payload: PushPayload,
): Promise<PushSendResult> {
  try {
    if (channel === 'webhook') {
      return await sendWebhookFetch(token, payload)
    }
    const raw = await pushoo(channel, {
      token,
      title: payload.title,
      content: payload.content,
    })
    const failure = classifyPushResult(channel, raw)
    return failure ? { ok: false, error: failure } : { ok: true }
  } catch (error) {
    return { ok: false, error: errorMessage(error) }
  }
}

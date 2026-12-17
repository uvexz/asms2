import pushoo from 'pushoo'
import type { NoticeOptions } from 'pushoo'

import type { PushChannelId } from '#/lib/push-channels'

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

function buildPushooOptions(
  channel: PushChannelId,
  token: string,
): { token: string; options?: NoticeOptions } {
  // pushoo 的 webhook 通道从 options.webhook.url 取地址，token 本身可为空
  if (channel === 'webhook') {
    return { token: '', options: { webhook: { url: token, method: 'POST' } } }
  }
  return { token }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('推送请求超时')), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

/**
 * 通过 pushoo 发送一条消息。任何异常都收敛为 `{ ok: false, error }`，
 * 由调用方决定是记 lastError 还是返回给用户。
 */
export async function sendPush(
  channel: PushChannelId,
  token: string,
  payload: PushPayload,
): Promise<PushSendResult> {
  try {
    const { token: pushooToken, options } = buildPushooOptions(channel, token)
    const raw = await withTimeout(
      Promise.resolve(
        pushoo(channel, {
          token: pushooToken,
          title: payload.title,
          content: payload.content,
          ...(options ? { options } : {}),
        }),
      ),
      PUSH_TIMEOUT_MS,
    )
    const failure = classifyPushResult(channel, raw)
    return failure ? { ok: false, error: failure } : { ok: true }
  } catch (error) {
    return { ok: false, error: errorMessage(error) }
  }
}

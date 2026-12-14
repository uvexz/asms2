import type { ErrorCode } from '#/server/errors'

/** 任何 i18next `t`（单/多 namespace）都能赋给这个最小签名 */
type AnyTranslate = (...args: never[]) => unknown

export interface LocalizableError {
  message?: string
  code?: string
  key?: string
  params?: Record<string, string | number>
}

export function errorInfoOf(error: unknown): LocalizableError {
  if (error instanceof Error) {
    const record = error as Error & {
      code?: unknown
      key?: unknown
      params?: unknown
    }
    return {
      message: record.message,
      code: typeof record.code === 'string' ? record.code : undefined,
      key: typeof record.key === 'string' ? record.key : undefined,
      params:
        record.params && typeof record.params === 'object'
          ? (record.params as Record<string, string | number>)
          : undefined,
    }
  }
  if (error && typeof error === 'object') {
    const record = error as {
      message?: unknown
      code?: unknown
      key?: unknown
      params?: unknown
    }
    return {
      message: typeof record.message === 'string' ? record.message : undefined,
      code: typeof record.code === 'string' ? record.code : undefined,
      key: typeof record.key === 'string' ? record.key : undefined,
      params:
        record.params && typeof record.params === 'object'
          ? (record.params as Record<string, string | number>)
          : undefined,
    }
  }
  return {}
}

function callTranslate(
  t: AnyTranslate,
  key: string,
  params?: Record<string, string | number>,
): string {
  const fn = t as unknown as (
    key: string,
    options?: Record<string, unknown>,
  ) => unknown
  return String(fn(key, params))
}

export function localizeErrorCode(
  t: AnyTranslate,
  code: ErrorCode | string,
): string {
  return callTranslate(t, `errors:${code}`)
}

/**
 * 把服务端错误转成当前语言文案：
 * 1. 显式消息键（AppError.key）
 * 2. 错误码对应的通用文案
 * 3. 兜底 generic
 */
export function localizeError(t: AnyTranslate, error: unknown): string {
  const info = errorInfoOf(error)
  if (info.key) return callTranslate(t, info.key, info.params)
  if (info.code) return localizeErrorCode(t, info.code)
  return callTranslate(t, 'errors:generic')
}

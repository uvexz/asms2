import { ProviderError } from './types'

interface ProviderErrorShape {
  message: string
  code?: string
}

/**
 * 适配器统一走这里：超时、非 2xx、网络错误都转成 ProviderError，
 * retryable 决定发件能否重试、Webhook 是否返回 5xx。
 */
export async function requestJson<T>(params: {
  url: string
  method?: string
  headers?: Record<string, string>
  body?: unknown
  label: string
  timeoutMs?: number
  redirect?: RequestRedirect
  parseError?: (status: number, payload: unknown) => ProviderErrorShape
}): Promise<T> {
  const hasBody = params.body !== undefined

  let response: Response
  try {
    response = await fetch(params.url, {
      method: params.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
        ...params.headers,
      },
      body: hasBody ? JSON.stringify(params.body) : undefined,
      redirect: params.redirect,
      signal: AbortSignal.timeout(params.timeoutMs ?? 15_000),
    })
  } catch (error) {
    const reason = error instanceof Error ? error.message : '未知错误'
    throw new ProviderError(`${params.label} 请求失败：${reason}`, {
      code: 'network_error',
      retryable: true,
    })
  }

  const text = await response.text()
  let payload: unknown = null
  if (text) {
    try {
      payload = JSON.parse(text)
    } catch {
      payload = text
    }
  }

  if (!response.ok) {
    const parsed = params.parseError?.(response.status, payload)
    throw new ProviderError(
      parsed?.message ?? `${params.label} 返回 HTTP ${response.status}`,
      {
        code: parsed?.code ?? `http_${response.status}`,
        httpStatus: response.status,
        // 408 表示服务商明确未受理，可以安全地用同一幂等键重试
        retryable:
          response.status === 408 ||
          response.status === 429 ||
          response.status >= 500,
      },
    )
  }

  return payload as T
}

export function trimBaseUrl(
  value: string | null | undefined,
  fallback: string,
) {
  return (value?.trim() || fallback).replace(/\/+$/, '')
}

/** 拉取二进制内容（附件），超时/非 2xx/超限统一转 ProviderError */
export async function downloadBinary(params: {
  url: string
  label: string
  maxBytes: number
  headers?: Record<string, string>
}): Promise<{ body: Uint8Array; contentType?: string }> {
  if (!params.url.startsWith('https://')) {
    throw new ProviderError(`${params.label} 下载地址必须是 https`, {
      code: 'invalid_download_url',
    })
  }
  let response: Response
  try {
    response = await fetch(params.url, {
      headers: params.headers,
      signal: AbortSignal.timeout(60_000),
    })
  } catch (error) {
    const reason = error instanceof Error ? error.message : '未知错误'
    throw new ProviderError(`${params.label} 下载失败：${reason}`, {
      code: 'network_error',
      retryable: true,
    })
  }
  if (!response.ok) {
    throw new ProviderError(`${params.label} 返回 HTTP ${response.status}`, {
      code: `http_${response.status}`,
      httpStatus: response.status,
      retryable:
        response.status === 408 ||
        response.status === 429 ||
        response.status >= 500,
    })
  }
  const declared = Number(response.headers.get('content-length') ?? 0)
  if (declared > params.maxBytes) {
    throw new ProviderError(`${params.label} 超过大小上限`, {
      code: 'attachment_too_large',
    })
  }
  const body = new Uint8Array(await response.arrayBuffer())
  if (body.byteLength > params.maxBytes) {
    throw new ProviderError(`${params.label} 超过大小上限`, {
      code: 'attachment_too_large',
    })
  }
  return {
    body,
    contentType: response.headers.get('content-type') ?? undefined,
  }
}

/** 从各家「附件下载地址」响应里取 URL：兼容顶层 / data 包裹与多种字段名 */
export function pickDownloadUrl(payload: unknown): string | null {
  const root = (
    payload && typeof payload === 'object' ? payload : {}
  ) as Record<string, unknown>
  const data = (
    root.data && typeof root.data === 'object' ? root.data : {}
  ) as Record<string, unknown>
  for (const source of [root, data]) {
    for (const key of ['download_url', 'downloadUrl', 'url', 'signed_url']) {
      const value = source[key]
      if (typeof value === 'string' && value) return value
    }
  }
  return null
}

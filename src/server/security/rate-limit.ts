/**
 * 进程内固定窗口限流。
 *
 * 只用在「认证之前就要读 body」的入口（服务商 Webhook）：这类请求在验签前就占用
 * 内存，需要在读流之前先挡掉。Better Auth 自带的限流只覆盖 `/api/auth/*`。
 *
 * 刻意不写库：Webhook 是投递主链路，DB 抖动不该让正常邮件丢。代价是多实例各算各的，
 * N 个实例 = N 倍额度 —— 它限制的是单实例的内存压力，跨实例总量仍要靠出口网络策略
 * 或 CDN 限流兜底。
 */

interface Bucket {
  count: number
  resetAt: number
}

export interface RateLimitResult {
  allowed: boolean
  remaining: number
  /** 被拒绝时给客户端的 Retry-After（秒） */
  retryAfterSeconds: number
}

const buckets = new Map<string, Bucket>()

/** 桶数量上限；超过就先清过期项，防止被随机 key 撑爆内存 */
const MAX_BUCKETS = 10_000

function prune(now: number) {
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key)
  }
}

export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number,
): RateLimitResult {
  const now = Date.now()

  if (buckets.size >= MAX_BUCKETS) {
    prune(now)
    if (buckets.size >= MAX_BUCKETS) {
      // 桶满了又都不过期：放行但不再记账，宁可少挡也不要被随机 key 撑爆内存
      return { allowed: true, remaining: limit, retryAfterSeconds: 0 }
    }
  }

  const current = buckets.get(key)
  if (!current || current.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs })
    return { allowed: true, remaining: limit - 1, retryAfterSeconds: 0 }
  }

  if (current.count >= limit) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
    }
  }

  current.count += 1
  return {
    allowed: true,
    remaining: limit - current.count,
    retryAfterSeconds: 0,
  }
}

/** 仅供测试使用：清空计数 */
export function resetRateLimits(): void {
  buckets.clear()
}

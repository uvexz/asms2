function isVercelRuntime(): boolean {
  const flag = process.env.VERCEL?.trim().toLowerCase()
  return Boolean(flag && flag !== '0' && flag !== 'false')
}

/**
 * SSE 开关：`SSE_ENABLED=0` 强制关闭，`SSE_ENABLED=1` 显式开启；
 * 未显式配置时 Vercel 默认关闭（避免无限 SSE 顶满 maxDuration），自托管默认开启。
 * 前端通过公开站点配置的 `sseEnabled` 读取该结果，关闭时不会发起 `/api/events`。
 */
export function isSseEnabled(): boolean {
  const raw = process.env.SSE_ENABLED?.trim().toLowerCase()
  if (raw === '0') return false
  if (raw === '1') return true
  return !isVercelRuntime()
}

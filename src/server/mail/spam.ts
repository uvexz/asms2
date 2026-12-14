import { eq } from 'drizzle-orm'

import { db } from '#/db/client'
import { spamFilter } from '#/db/schema'
import { decryptSecret, encryptSecret, last4 } from '#/server/crypto/secret-box'
import { AppError, logError } from '#/server/errors'

export type SpamAction = 'spam' | 'trash' | 'archive' | 'reject'

/** TypeSafe System One 请求超时；收件链路不能被外部模型拖死，超时按「非垃圾」处理 */
const DECISION_TIMEOUT_MS = 8_000
/** 送给模型判定的正文字符上限，避免超大邮件耗费额度 */
const MAX_DECISION_TEXT_CHARS = 6_000
/** noul 概率达到该阈值即判定为垃圾邮件 */
const SPAM_PROBABILITY_THRESHOLD = 0.5

export interface SpamFilterView {
  enabled: boolean
  baseUrl: string | null
  model: string | null
  action: SpamAction
  hasApiKey: boolean
  apiKeyLast4: string | null
  /** 是否已具备开启自动屏蔽的必要配置 */
  configured: boolean
  updatedAt: number | null
}

export interface SaveSpamFilterInput {
  enabled: boolean
  baseUrl?: string
  model?: string
  action: SpamAction
  /** 留空表示沿用已保存的 Key；仅 clearApiKey 时清空 */
  apiKey?: string
  clearApiKey?: boolean
}

function defaultView(): SpamFilterView {
  return {
    enabled: false,
    baseUrl: null,
    model: null,
    action: 'spam',
    hasApiKey: false,
    apiKeyLast4: null,
    configured: false,
    updatedAt: null,
  }
}

function normalizeBaseUrl(input: string): string {
  const value = input.trim().replace(/\/+$/, '')
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new AppError('validation_failed', 'Base URL 不是合法的网址', 400)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new AppError('validation_failed', 'Base URL 只支持 http / https', 400)
  }
  return value
}

/** 拼出 TypeSafe System One 地址；允许用户直接填完整 endpoint 或带 /v1 的根地址 */
function resolveSystemOneEndpoint(baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, '')
  if (/\/systemone$/i.test(base)) return base
  if (/\/v1$/i.test(base)) return `${base}/systemone`
  return `${base}/v1/systemone`
}

export async function getSpamFilterView(
  userId: string,
): Promise<SpamFilterView> {
  const row = (
    await db
      .select()
      .from(spamFilter)
      .where(eq(spamFilter.userId, userId))
      .limit(1)
  ).at(0)
  if (!row) return defaultView()

  return {
    enabled: row.enabled,
    baseUrl: row.baseUrl,
    model: row.model,
    action: row.action,
    hasApiKey: Boolean(row.apiKeyEnc),
    apiKeyLast4: row.apiKeyLast4,
    configured: Boolean(row.baseUrl && row.model && row.apiKeyEnc),
    updatedAt: row.updatedAt.getTime(),
  }
}

export async function saveSpamFilter(
  userId: string,
  input: SaveSpamFilterInput,
): Promise<SpamFilterView> {
  const existing = (
    await db
      .select()
      .from(spamFilter)
      .where(eq(spamFilter.userId, userId))
      .limit(1)
  ).at(0)

  const baseUrl =
    input.baseUrl === undefined
      ? (existing?.baseUrl ?? null)
      : input.baseUrl.trim()
        ? normalizeBaseUrl(input.baseUrl)
        : null
  const model =
    input.model === undefined
      ? (existing?.model ?? null)
      : input.model.trim() || null

  let apiKeyEnc = existing?.apiKeyEnc ?? null
  let apiKeyLast4 = existing?.apiKeyLast4 ?? null
  if (input.clearApiKey) {
    apiKeyEnc = null
    apiKeyLast4 = null
  } else if (input.apiKey && input.apiKey.trim()) {
    const plain = input.apiKey.trim()
    apiKeyEnc = encryptSecret(plain)
    apiKeyLast4 = last4(plain)
  }

  if (input.enabled) {
    if (!baseUrl) {
      throw new AppError(
        'validation_failed',
        '开启自动屏蔽前请填写 Base URL',
        400,
      )
    }
    if (!model) {
      throw new AppError(
        'validation_failed',
        '开启自动屏蔽前请填写模型名称',
        400,
      )
    }
    if (!apiKeyEnc) {
      throw new AppError(
        'validation_failed',
        '开启自动屏蔽前请填写 API Key',
        400,
      )
    }
  }

  const now = new Date()
  await db
    .insert(spamFilter)
    .values({
      userId,
      enabled: input.enabled,
      baseUrl,
      apiKeyEnc,
      apiKeyLast4,
      model,
      action: input.action,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: spamFilter.userId,
      set: {
        enabled: input.enabled,
        baseUrl,
        apiKeyEnc,
        apiKeyLast4,
        model,
        action: input.action,
        updatedAt: now,
      },
    })

  return getSpamFilterView(userId)
}

interface SystemOneResponse {
  model?: unknown
  answers?: Record<string, { type?: string; noul?: unknown }>
}

export interface SpamTestResult {
  model: string
  probability: number
  spam: boolean
}

interface SpamModelConfig {
  baseUrl: string
  model: string
  apiKey: string
}

interface SpamState {
  from: string
  subject: string
  text: string
}

/** 读取 answers.spam.noul；格式不符返回 null */
function readSpamProbability(payload: SystemOneResponse): number | null {
  const answer = payload.answers?.spam
  if (!answer || answer.type !== 'noul') return null
  return typeof answer.noul === 'number' ? answer.noul : null
}

function truncateError(text: string): string {
  const trimmed = text.trim()
  return trimmed.length > 200 ? `${trimmed.slice(0, 200)}…` : trimmed
}

/** 统一调用 System One；失败抛 AppError，由调用方决定放行还是报错 */
async function callSystemOne(
  config: SpamModelConfig,
  state: SpamState,
): Promise<{ model: string; probability: number }> {
  let response: Response
  try {
    response = await fetch(resolveSystemOneEndpoint(config.baseUrl), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        state,
        questions: {
          spam: {
            type: 'noul',
            instructions:
              '这封邮件是否为垃圾邮件（包含广告推广、钓鱼、诈骗、恶意链接或批量营销）？',
            criteria: {
              true: '广告推广、钓鱼、诈骗、恶意链接或批量营销等垃圾邮件',
              false: '正常私人往来、事务通知、账单、验证码等非垃圾邮件',
            },
          },
        },
      }),
      signal: AbortSignal.timeout(DECISION_TIMEOUT_MS),
    })
  } catch (error) {
    const timedOut =
      error instanceof Error &&
      (error.name === 'TimeoutError' || error.name === 'AbortError')
    throw new AppError(
      'provider_error',
      timedOut
        ? `决策模型请求超时（${DECISION_TIMEOUT_MS / 1000} 秒）`
        : '无法连接决策模型，请检查 Base URL 和网络',
      502,
    )
  }

  const raw = await response.text()
  if (!response.ok) {
    throw new AppError(
      'provider_error',
      `决策模型返回 ${response.status}${raw ? `：${truncateError(raw)}` : ''}`,
      502,
    )
  }

  let payload: SystemOneResponse
  try {
    payload = JSON.parse(raw) as SystemOneResponse
  } catch {
    throw new AppError('provider_error', '决策模型返回的不是合法 JSON', 502)
  }

  const probability = readSpamProbability(payload)
  if (probability === null) {
    throw new AppError(
      'provider_error',
      '决策模型返回中缺少 answers.spam.noul',
      502,
    )
  }

  return {
    model: typeof payload.model === 'string' ? payload.model : config.model,
    probability,
  }
}

/**
 * 收件链路用：命中垃圾邮件时返回对应处理动作，否则返回 null。
 * 未启用 / 未配置 / 请求失败 / 超时 / 解析失败都返回 null（fail-open），
 * 保证反垃圾能力异常时不影响正常收件。
 */
export async function decideSpamForUser(
  userId: string,
  input: {
    from: string
    fromName: string | null
    subject: string
    text: string
  },
): Promise<SpamAction | null> {
  const row = (
    await db
      .select()
      .from(spamFilter)
      .where(eq(spamFilter.userId, userId))
      .limit(1)
  ).at(0)
  if (!row || !row.enabled || !row.baseUrl || !row.model || !row.apiKeyEnc) {
    return null
  }

  let apiKey: string
  try {
    apiKey = decryptSecret(row.apiKeyEnc)
  } catch (error) {
    logError('[spam] 解密 API Key 失败:', error)
    return null
  }

  const state: SpamState = {
    from: input.fromName ? `${input.fromName} <${input.from}>` : input.from,
    subject: input.subject,
    text: input.text.slice(0, MAX_DECISION_TEXT_CHARS),
  }

  try {
    const { probability } = await callSystemOne(
      { baseUrl: row.baseUrl, model: row.model, apiKey },
      state,
    )
    return probability >= SPAM_PROBABILITY_THRESHOLD ? row.action : null
  } catch (error) {
    logError('[spam] 决策模型请求失败:', error)
    return null
  }
}

/** 设置页「测试模型」用的固定样本：明显的垃圾邮件 */
const TEST_STATE: SpamState = {
  from: 'promo@example.com',
  subject: '限时优惠：立即领取大奖',
  text: '恭喜您获得抽奖资格！点击链接立即领取 100% 中奖的丰厚奖品，数量有限，机不可失。',
}

/**
 * 用当前表单值（或已保存的配置）发起一次真实判定。
 * 与收件链路不同，这里把错误抛给前端，方便用户看到具体失败原因。
 */
export async function testSpamFilter(
  userId: string,
  input: { baseUrl?: string; model?: string; apiKey?: string },
): Promise<SpamTestResult> {
  const row = (
    await db
      .select()
      .from(spamFilter)
      .where(eq(spamFilter.userId, userId))
      .limit(1)
  ).at(0)

  const baseUrlRaw = input.baseUrl?.trim() || row?.baseUrl || ''
  const model = input.model?.trim() || row?.model || ''
  if (!baseUrlRaw) {
    throw new AppError('validation_failed', '请先填写 Base URL', 400)
  }
  if (!model) {
    throw new AppError('validation_failed', '请先填写模型名称', 400)
  }

  let apiKey = input.apiKey?.trim() || ''
  if (!apiKey && row?.apiKeyEnc) {
    try {
      apiKey = decryptSecret(row.apiKeyEnc)
    } catch (error) {
      logError('[spam] 解密 API Key 失败:', error)
      throw new AppError(
        'internal',
        '已保存的 API Key 无法解密，请重新填写',
        500,
      )
    }
  }
  if (!apiKey) {
    throw new AppError('validation_failed', '请先填写 API Key', 400)
  }

  const baseUrl = normalizeBaseUrl(baseUrlRaw)
  const result = await callSystemOne({ baseUrl, model, apiKey }, TEST_STATE)

  return {
    model: result.model,
    probability: result.probability,
    spam: result.probability >= SPAM_PROBABILITY_THRESHOLD,
  }
}

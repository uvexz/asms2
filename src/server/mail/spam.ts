import { and, desc, eq, lt, or } from 'drizzle-orm'
import { customAlphabet } from 'nanoid'

import { db } from '#/db/client'
import { spamDecision, spamFilter } from '#/db/schema'
import { decryptSecret, encryptSecret, last4 } from '#/server/crypto/secret-box'
import { AppError, logError } from '#/server/errors'
import { checkRateLimit } from '#/server/security/rate-limit'

import { normalizeApiBaseUrl } from './provider-url'

export type SpamAction = 'spam' | 'trash' | 'archive' | 'reject'

export type SpamDecisionOutcome = 'ham' | SpamAction | 'error'

const idPart = customAlphabet('abcdefghijklmnopqrstuvwxyz0123456789', 20)

/** TypeSafe System One 请求超时；收件链路不能被外部模型拖死，超时按「非垃圾」处理 */
const DECISION_TIMEOUT_MS = 8_000
/** 送给模型判定的正文字符上限，避免超大邮件耗费额度 */
const MAX_DECISION_TEXT_CHARS = 6_000
/** noul 概率达到该阈值即判定为垃圾邮件 */
const SPAM_PROBABILITY_THRESHOLD = 0.5
/** 台账字段截断上限，避免异常输入撑大记录表 */
const MAX_RECORD_ADDRESS_CHARS = 320
const MAX_RECORD_SUBJECT_CHARS = 500
const MAX_RECORD_MODEL_CHARS = 120
const MAX_RECORD_ERROR_CHARS = 300
/** 设置页默认每页条数 */
const DEFAULT_DECISION_PAGE_SIZE = 20
const MAX_DECISION_PAGE_SIZE = 100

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

export interface SpamDecisionView {
  id: string
  fromAddress: string
  subject: string | null
  model: string | null
  /** 垃圾邮件概率；调用失败时为 null */
  probability: number | null
  outcome: SpamDecisionOutcome
  error: string | null
  /** 毫秒时间戳 */
  createdAt: number
}

export interface SpamDecisionPage {
  rows: SpamDecisionView[]
  hasMore: boolean
  /** keyset 游标（createdAtMs_id）；传入 cursor 后不再依赖深 OFFSET */
  nextCursor: string | null
}

function encodeDecisionCursor(row: { createdAt: number; id: string }): string {
  return Buffer.from(`${row.createdAt}:${row.id}`, 'utf8').toString('base64url')
}

function parseDecisionCursor(raw: string): { at: Date; id: string } {
  const decoded = /^[A-Za-z0-9_-]+$/.test(raw)
    ? Buffer.from(raw, 'base64url').toString('utf8')
    : ''
  const index = decoded.indexOf(':')
  const ms = index > 0 ? Number(decoded.slice(0, index)) : NaN
  const id = index > 0 ? decoded.slice(index + 1) : ''
  if (!Number.isSafeInteger(ms) || ms <= 0 || !id) {
    throw new AppError('validation_failed', 'cursor 格式不正确', 400)
  }
  return { at: new Date(ms), id }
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
  // 与管理员配置的服务商地址共用同一套 SSRF 校验：生产环境强制 https，
  // 拒绝本机 / 内网 / 链路本地地址与 URL 内嵌账号密码。
  const normalized = normalizeApiBaseUrl(value)
  if (!normalized) {
    throw new AppError('validation_failed', 'Base URL 不是合法的网址', 400)
  }
  return normalized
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

function sliceRecord(value: string | null | undefined, max: number) {
  if (!value) return null
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, max) : null
}

/**
 * 写入一条决策记录。记录只是观测信息，任何失败都不能影响收件主链路，
 * 因此内部吞掉异常只记日志。
 */
interface SpamDecisionRecordInput {
  userId: string
  fromAddress: string
  subject: string | null
  model: string | null
  probability: number | null
  outcome: SpamDecisionOutcome
  error?: string | null
}

function buildSpamDecisionInsert(input: SpamDecisionRecordInput) {
  return db.insert(spamDecision).values({
    id: idPart(),
    userId: input.userId,
    fromAddress: input.fromAddress.slice(0, MAX_RECORD_ADDRESS_CHARS),
    subject: sliceRecord(input.subject, MAX_RECORD_SUBJECT_CHARS),
    model: sliceRecord(input.model, MAX_RECORD_MODEL_CHARS),
    probability: input.probability,
    outcome: input.outcome,
    error: sliceRecord(input.error, MAX_RECORD_ERROR_CHARS),
    createdAt: new Date(),
  })
}

export type SpamDecisionInsertStatement = ReturnType<
  typeof buildSpamDecisionInsert
>

async function recordSpamDecision(
  input: SpamDecisionRecordInput,
): Promise<void> {
  try {
    await buildSpamDecisionInsert(input)
  } catch (error) {
    logError('[spam] 写入决策处理记录失败:', error)
  }
}

/** 当前用户的反垃圾处理记录，按时间倒序分页；只返回该用户自己的记录 */
export async function listSpamDecisions(
  userId: string,
  input: { limit?: number; offset?: number; cursor?: string } = {},
): Promise<SpamDecisionPage> {
  const limit = Math.min(
    Math.max(input.limit ?? DEFAULT_DECISION_PAGE_SIZE, 1),
    MAX_DECISION_PAGE_SIZE,
  )
  const offset = Math.max(input.offset ?? 0, 0)
  const cursor = input.cursor ? parseDecisionCursor(input.cursor) : null

  const cursorFilter = cursor
    ? or(
        lt(spamDecision.createdAt, cursor.at),
        and(
          eq(spamDecision.createdAt, cursor.at),
          lt(spamDecision.id, cursor.id),
        ),
      )
    : undefined

  const query = db
    .select({
      id: spamDecision.id,
      fromAddress: spamDecision.fromAddress,
      subject: spamDecision.subject,
      model: spamDecision.model,
      probability: spamDecision.probability,
      outcome: spamDecision.outcome,
      error: spamDecision.error,
      createdAt: spamDecision.createdAt,
    })
    .from(spamDecision)
    .where(and(eq(spamDecision.userId, userId), cursorFilter))
    .orderBy(desc(spamDecision.createdAt), desc(spamDecision.id))
    .limit(limit + 1)

  const rows = await (cursor ? query : query.offset(offset))

  const hasMore = rows.length > limit
  const sliced = hasMore ? rows.slice(0, limit) : rows
  const last = sliced.at(-1)
  return {
    rows: sliced.map((row) => ({
      ...row,
      createdAt: row.createdAt.getTime(),
    })),
    hasMore,
    nextCursor:
      hasMore && last
        ? encodeDecisionCursor({
            createdAt: last.createdAt.getTime(),
            id: last.id,
          })
        : null,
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
  // 更换目标地址时必须重新填写 Key：否则旧 Key 会被发往新主机，
  // 用户改个 Base URL 就能把已保存的密钥送去任意地址。
  const existingBaseUrl = existing?.baseUrl
    ? (() => {
        try {
          return normalizeBaseUrl(existing.baseUrl)
        } catch {
          // 历史脏配置：按原值比较，允许用户通过重新保存修正
          return existing.baseUrl
        }
      })()
    : null
  if (
    baseUrl !== null &&
    existingBaseUrl !== null &&
    baseUrl !== existingBaseUrl &&
    !input.apiKey?.trim() &&
    !input.clearApiKey
  ) {
    throw new AppError(
      'validation_failed',
      '修改 Base URL 时请重新填写 API Key',
      400,
    )
  }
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
      // 不允许跟随跳转：否则公网地址 302 到内网仍然绕过校验
      redirect: 'error',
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
    // 不把上游响应正文回显给调用方：混合内容/内网探测都可能经由错误信息外泄
    throw new AppError('provider_error', `决策模型返回 ${response.status}`, 502)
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
export interface DecideSpamOptions {
  /**
   * 收集待写入的 INSERT 语句而不立即执行，供 ingest 在主邮件落库后统一批量写。
   * 不传时保持原行为：内部直接写入并吞掉异常。
   */
  collectStatement?: (stmt: SpamDecisionInsertStatement) => void
}

export async function decideSpamForUser(
  userId: string,
  input: {
    from: string
    fromName: string | null
    subject: string
    text: string
  },
  options: DecideSpamOptions = {},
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

  const recordBase = {
    userId,
    fromAddress: input.from,
    subject: input.subject,
    model: row.model,
  }

  const emitRecord = (record: SpamDecisionRecordInput): Promise<void> => {
    if (options.collectStatement) {
      options.collectStatement(buildSpamDecisionInsert(record))
      return Promise.resolve()
    }
    return recordSpamDecision(record)
  }

  let apiKey: string
  try {
    apiKey = decryptSecret(row.apiKeyEnc)
  } catch (error) {
    logError('[spam] 解密 API Key 失败:', error)
    await emitRecord({
      ...recordBase,
      probability: null,
      outcome: 'error',
      error: '已保存的 API Key 无法解密，请重新填写',
    })
    return null
  }

  const state: SpamState = {
    from: input.fromName ? `${input.fromName} <${input.from}>` : input.from,
    subject: input.subject,
    text: input.text.slice(0, MAX_DECISION_TEXT_CHARS),
  }

  try {
    // 历史配置可能是在加入 SSRF 校验前保存的，调用前再校验一次
    const baseUrl = normalizeBaseUrl(row.baseUrl)
    const { probability, model } = await callSystemOne(
      { baseUrl, model: row.model, apiKey },
      state,
    )
    const spam = probability >= SPAM_PROBABILITY_THRESHOLD
    await emitRecord({
      ...recordBase,
      model,
      probability,
      outcome: spam ? row.action : 'ham',
    })
    return spam ? row.action : null
  } catch (error) {
    logError('[spam] 决策模型请求失败:', error)
    await emitRecord({
      ...recordBase,
      probability: null,
      outcome: 'error',
      error: error instanceof AppError ? error.message : '决策模型请求失败',
    })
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
  const limit = checkRateLimit(`spam-test:${userId}`, 10, 60_000)
  if (!limit.allowed) {
    throw new AppError('rate_limited', '测试过于频繁，请稍后再试', 429)
  }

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

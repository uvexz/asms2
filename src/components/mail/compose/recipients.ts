import { parseAddress } from '#/lib/email-address'

/** 收件人输入框的受控状态：已确认的地址 chips + 正在输入的一小段文字。 */
export interface RecipientInput {
  tokens: string[]
  text: string
}

/**
 * 按逗号、分号、换行拆地址；引号与尖括号里的分隔符保留，
 * 这样 `"Doe, John" <john@example.com>` 不会被拆成两个人。
 */
export function splitRecipientTokens(input: string): string[] {
  const result: string[] = []
  let current = ''
  let inQuote = false
  let inAngle = false

  for (const char of input) {
    if (char === '"') inQuote = !inQuote
    if (char === '<') inAngle = true
    if (char === '>') inAngle = false
    if (
      (char === ',' || char === ';' || char === '\n') &&
      !inQuote &&
      !inAngle
    ) {
      if (current.trim()) result.push(current.trim())
      current = ''
      continue
    }
    current += char
  }
  if (current.trim()) result.push(current.trim())
  return result
}

/** 一边读一边把分隔符前的地址确认为 chip，最后一段留在输入框里。 */
export function parseRecipientInput(input: string): RecipientInput {
  const tokens: string[] = []
  let current = ''
  let inQuote = false
  let inAngle = false

  for (const char of input) {
    if (char === '"') inQuote = !inQuote
    if (char === '<') inAngle = true
    if (char === '>') inAngle = false
    if (
      (char === ',' || char === ';' || char === '\n') &&
      !inQuote &&
      !inAngle
    ) {
      if (current.trim()) tokens.push(current.trim())
      current = ''
      continue
    }
    current += char
  }
  return { tokens, text: current.replace(/^\s+/, '') }
}

function addressKey(value: string): string {
  return parseAddress(value).address
}

/** 合并到已有 chips，并按邮箱地址去重。 */
export function addRecipientTokens(
  current: string[],
  additions: string[],
): string[] {
  const next = [...current]
  const seen = new Set(current.map(addressKey))
  for (const raw of additions) {
    const token = raw.trim()
    if (!token) continue
    const key = addressKey(token)
    if (seen.has(key)) continue
    seen.add(key)
    next.push(token)
  }
  return next
}

export function recipientsFromString(value?: string): RecipientInput {
  return { tokens: splitRecipientTokens(value ?? ''), text: '' }
}

/** 把输入框里的最后一段也并进 chips；空字符串不算地址。 */
export function commitRecipientInput(value: RecipientInput): RecipientInput {
  const parsed = parseRecipientInput(value.text)
  const additions = [...parsed.tokens]
  if (parsed.text.trim()) additions.push(parsed.text.trim())
  return {
    tokens: addRecipientTokens(value.tokens, additions),
    text: '',
  }
}

/** 提交给 sendMailFn 的地址列表，包含尚未按回车确认的最后一段。 */
export function collectRecipients(value: RecipientInput): string[] {
  return commitRecipientInput(value).tokens
}

export function serializeRecipients(value: RecipientInput): string {
  return collectRecipients(value).join(', ')
}

/**
 * 黑名单 / 收件规则的纯匹配逻辑（无 IO，前后端共用、便于单测）。
 *
 * - address：完整地址精确匹配
 * - domain ：域名本身及其所有子域名
 * - pattern：含 `*` 的通配串，匹配整个地址；`*` 匹配任意长度字符
 *
 * 通配匹配用经典的贪心 + 单回溯点算法，最坏 O(n·m)，不构造正则，没有 ReDoS 风险。
 */

export type BlockKind = 'address' | 'domain' | 'pattern'
export type InboundRuleAction = 'archive' | 'star' | 'mark_read' | 'trash'

/** 通配串最大长度（与邮箱地址上限一致） */
export const MAX_PATTERN_LENGTH = 254

const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
export const DOMAIN_PATTERN = new RegExp(`^${LABEL}(?:\\.${LABEL})+$`)

/** 通配串允许的字符：不含 LIKE 通配符 % 与空白，`_` 下推 SQL 时会被转义 */
const PATTERN_CHARS = /^[a-z0-9.\-_+@*]+$/

/** 按输入自动判断类型：含 * → 通配；以 @ 开头或不含 @ → 域名；否则地址 */
export function detectBlockKind(input: string): BlockKind {
  const value = input.trim()
  if (value.includes('*')) return 'pattern'
  if (value.startsWith('@') || !value.includes('@')) return 'domain'
  return 'address'
}

/** 归一化域名：去 @ 前缀与末尾点、转小写；非法返回 null */
export function normalizeDomain(input: string): string | null {
  const value = input
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/\.+$/, '')
  return DOMAIN_PATTERN.test(value) ? value : null
}

/** 归一化通配串：转小写、合并连续 *；拒绝超长、非法字符与「全是通配」的串 */
export function normalizePattern(input: string): string | null {
  const value = input.trim().toLowerCase().replace(/\*+/g, '*')
  if (!value || value.length > MAX_PATTERN_LENGTH) return null
  if (!value.includes('*') || !PATTERN_CHARS.test(value)) return null
  // `*`、`*@*`、`*.*` 之类会拉黑所有邮件，必须至少有一个实义字符
  if (/^[*@.]+$/.test(value)) return null
  return value
}

/** 通配匹配（大小写由调用方先统一）；无正则、无递归 */
export function globMatch(pattern: string, text: string): boolean {
  let p = 0
  let t = 0
  let star = -1
  let mark = 0
  while (t < text.length) {
    if (p < pattern.length && pattern[p] !== '*' && pattern[p] === text[t]) {
      p++
      t++
    } else if (p < pattern.length && pattern[p] === '*') {
      star = p++
      mark = t
    } else if (star !== -1) {
      p = star + 1
      t = ++mark
    } else {
      return false
    }
  }
  while (p < pattern.length && pattern[p] === '*') p++
  return p === pattern.length
}

/** 发件域名是否等于规则域名或是其子域名 */
export function domainMatches(
  ruleDomain: string,
  senderDomain: string,
): boolean {
  return senderDomain === ruleDomain || senderDomain.endsWith(`.${ruleDomain}`)
}

/** a.b.example.com → [a.b.example.com, b.example.com, example.com]，用于走索引查询 */
export function domainSuffixes(domain: string): string[] {
  const parts = domain.split('.')
  const out: string[] = []
  for (let i = 0; i < parts.length - 1; i++) out.push(parts.slice(i).join('.'))
  return out
}

export interface SenderMatcher {
  kind: BlockKind
  value: string
}

export function matchesSender(
  entry: SenderMatcher,
  fromAddress: string,
): boolean {
  const address = fromAddress.trim().toLowerCase()
  const at = address.lastIndexOf('@')
  if (at <= 0 || at === address.length - 1) return false
  const value = entry.value.toLowerCase()
  switch (entry.kind) {
    case 'address':
      return address === value
    case 'domain':
      return domainMatches(value, address.slice(at + 1))
    case 'pattern':
      return globMatch(value, address)
  }
}

export interface InboundRuleLike {
  matchKind: BlockKind
  matchValue: string
  subjectContains: string | null
  action: InboundRuleAction
}

export interface InboundPlacement {
  folder: 'inbox' | 'archive' | 'trash' | 'spam'
  isRead: boolean
  isStarred: boolean
}

/**
 * 按收件规则决定新邮件的落点与标记。多条命中时叠加：
 * 星标 / 已读累加；文件夹回收站优先于归档。
 */
export function decideInboundPlacement(
  rules: readonly InboundRuleLike[],
  input: { from: string; subject: string },
): InboundPlacement {
  const placement: InboundPlacement = {
    folder: 'inbox',
    isRead: false,
    isStarred: false,
  }
  const subject = input.subject.toLowerCase()
  for (const rule of rules) {
    if (
      !matchesSender(
        { kind: rule.matchKind, value: rule.matchValue },
        input.from,
      )
    ) {
      continue
    }
    if (
      rule.subjectContains &&
      !subject.includes(rule.subjectContains.toLowerCase())
    ) {
      continue
    }
    switch (rule.action) {
      case 'star':
        placement.isStarred = true
        break
      case 'mark_read':
        placement.isRead = true
        break
      case 'archive':
        if (placement.folder === 'inbox') placement.folder = 'archive'
        break
      case 'trash':
        placement.folder = 'trash'
        break
    }
  }
  return placement
}

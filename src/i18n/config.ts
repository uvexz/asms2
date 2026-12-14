export const SUPPORTED_LOCALES = ['en', 'zh-CN', 'zh-TW'] as const

export type Locale = (typeof SUPPORTED_LOCALES)[number]

export const DEFAULT_LOCALE: Locale = 'zh-CN'

/** 非 httpOnly：客户端切换语言时要能读能写 */
export const LOCALE_COOKIE = 'asms2_locale'
export const LOCALE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365

/** 各语言的母语名称，切换器里不翻译语言名本身 */
export const LOCALE_LABELS: Record<Locale, string> = {
  en: 'English',
  'zh-CN': '简体中文',
  'zh-TW': '繁體中文',
}

export function isLocale(value: unknown): value is Locale {
  return (
    typeof value === 'string' &&
    (SUPPORTED_LOCALES as ReadonlyArray<string>).includes(value)
  )
}

/**
 * 把任意 BCP 47 / 浏览器语言标签归一为本站支持的三种语言。
 * 繁体优先于简体判断：zh-TW / zh-HK / zh-Hant / zh-MO 归到繁体。
 */
export function normalizeLocale(input: string | null | undefined): Locale {
  if (!input) return DEFAULT_LOCALE
  const raw = input.trim().toLowerCase().replace(/_/g, '-')
  if (!raw) return DEFAULT_LOCALE
  if (raw.startsWith('zh')) {
    if (
      raw.includes('hant') ||
      raw.includes('-tw') ||
      raw.includes('-hk') ||
      raw.includes('-mo')
    ) {
      return 'zh-TW'
    }
    return 'zh-CN'
  }
  if (raw.startsWith('en')) return 'en'
  return DEFAULT_LOCALE
}

/**
 * 解析 `Accept-Language`，按 q 值从高到低取第一个能识别的语言。
 * 只做粗略解析：格式错误的片段直接跳过，不影响整体回退。
 */
export function localeFromAcceptLanguage(
  header: string | null | undefined,
): Locale {
  if (!header) return DEFAULT_LOCALE
  const parts = header
    .split(',')
    .map((part) => {
      const [tag, ...params] = part.trim().split(';')
      let q = 1
      for (const param of params) {
        const match = /^\s*q\s*=\s*([0-9.]+)\s*$/i.exec(param)
        if (match) {
          const parsed = Number(match[1])
          if (Number.isFinite(parsed)) q = parsed
        }
      }
      return { tag: tag.trim(), q }
    })
    .filter((part) => part.tag && part.tag !== '*')
    .sort((a, b) => b.q - a.q)

  for (const part of parts) {
    const locale = normalizeLocale(part.tag)
    if (isLocale(locale)) return locale
  }
  return DEFAULT_LOCALE
}

import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'

import { DEFAULT_LOCALE, SUPPORTED_LOCALES, normalizeLocale } from './config'
import type { Locale } from './config'
import type { enResources } from './resources'
import { NAMESPACES, resources } from './resources'

type EnResources = typeof enResources

declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'common'
    resources: EnResources
  }
}

type I18n = ReturnType<typeof i18n.createInstance>

const instances = new Map<Locale, I18n>()

function createInstance(locale: Locale): I18n {
  const instance = i18n.createInstance()
  void instance.use(initReactI18next).init({
    resources,
    lng: locale,
    fallbackLng: DEFAULT_LOCALE,
    supportedLngs: [...SUPPORTED_LOCALES],
    defaultNS: 'common',
    ns: [...NAMESPACES],
    interpolation: { escapeValue: false },
    returnNull: false,
    initAsync: false,
    react: { useSuspense: false },
  })
  return instance
}

/**
 * 每个 locale 一个实例，语言在创建时固定，之后绝不调用 changeLanguage。
 * 资源是静态的，因此跨 SSR 请求复用同一个实例不会串语言。
 */
export function getI18n(locale: Locale): I18n {
  const normalized = normalizeLocale(locale)
  const cached = instances.get(normalized)
  if (cached) return cached
  const created = createInstance(normalized)
  instances.set(normalized, created)
  return created
}

/** 供 `head()` 等非 React 场景使用：按 locale 取翻译 */
export function translateForLocale(
  locale: string,
  key: string,
  options?: Record<string, unknown>,
): string {
  const t = getI18n(normalizeLocale(locale)).t as unknown as (
    key: string,
    options?: Record<string, unknown>,
  ) => string
  return String(t(key, options))
}

// 兜底导出：调用方明确需要英文资源类型时使用
export type { EnResources }

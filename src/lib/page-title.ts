import { DEFAULT_LOCALE, normalizeLocale } from '#/i18n/config'
import type { Locale } from '#/i18n/config'
import { translateForLocale } from '#/i18n'

/**
 * 页面标题统一带上站点名。
 *
 * 站点名由根路由 loader 提供；子路由的 `head()` 通过 `matches` 拿到根匹配的
 * loaderData，避免每条路由为了一个标题再多查一次站点配置。SSR 与客户端导航
 * 时 `matches` 里都已经有根匹配的 loaderData，所以标题在首屏和切页后一致。
 */
const FALLBACK_SITE_NAME = 'asms2'

/** `head()` 只用到匹配的这两个字段，收窄类型避免把路由泛型带进来。 */
type HeadMatch = {
  routeId?: string
  loaderData?: unknown
}

function rootMatch(matches: ReadonlyArray<HeadMatch>): HeadMatch | undefined {
  return matches.find((match) => match.routeId === '__root__') ?? matches.at(0)
}

export function siteNameFromMatches(matches: ReadonlyArray<HeadMatch>): string {
  const site = (
    rootMatch(matches)?.loaderData as
      { site?: { siteName?: string } } | null | undefined
  )?.site
  return site?.siteName?.trim() || FALLBACK_SITE_NAME
}

export function localeFromMatches(matches: ReadonlyArray<HeadMatch>): Locale {
  const locale = (
    rootMatch(matches)?.loaderData as
      { locale?: string | null } | null | undefined
  )?.locale
  return locale ? normalizeLocale(locale) : DEFAULT_LOCALE
}

/**
 * 生成 `页面名 · 站点名` 形式的标题；重复调用不会叠加站点名。
 * `titleKey` 是翻译键（如 `mail:title`），按当前 locale 解析。
 */
export function pageTitle(
  titleKey: string,
  matches: ReadonlyArray<HeadMatch>,
): string {
  const siteName = siteNameFromMatches(matches)
  const locale = localeFromMatches(matches)
  // 翻译缺失时 i18next 返回去掉命名空间前缀的 key（而非原样返回），
  // 所以用 defaultValue 让缺失翻译变成空串，走下方空值兜底，避免 key 泄漏进标题。
  const trimmed = translateForLocale(locale, titleKey, {
    defaultValue: '',
  }).trim()
  if (!trimmed) return siteName
  if (trimmed === siteName || trimmed.endsWith(` · ${siteName}`)) {
    return trimmed
  }
  return `${trimmed} · ${siteName}`
}

/** 供路由 `head` 直接使用的工厂：`head: pageHead('auth:login.title')`。 */
export function pageHead(titleKey: string) {
  return ({ matches }: { matches: ReadonlyArray<HeadMatch> }) => ({
    meta: [{ title: pageTitle(titleKey, matches) }],
  })
}

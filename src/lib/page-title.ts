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

export function siteNameFromMatches(matches: ReadonlyArray<HeadMatch>): string {
  const root =
    matches.find((match) => match.routeId === '__root__') ?? matches.at(0)
  const site = (
    root?.loaderData as { site?: { siteName?: string } } | null | undefined
  )?.site
  return site?.siteName?.trim() || FALLBACK_SITE_NAME
}

/**
 * 生成 `页面名 · 站点名` 形式的标题；重复调用不会叠加站点名。
 */
export function pageTitle(
  title: string,
  matches: ReadonlyArray<HeadMatch>,
): string {
  const siteName = siteNameFromMatches(matches)
  const trimmed = title.trim()
  if (!trimmed) return siteName
  if (trimmed === siteName || trimmed.endsWith(` · ${siteName}`)) {
    return trimmed
  }
  return `${trimmed} · ${siteName}`
}

/** 供路由 `head` 直接使用的工厂：`head: pageHead('登录')`。 */
export function pageHead(title: string) {
  return ({ matches }: { matches: ReadonlyArray<HeadMatch> }) => ({
    meta: [{ title: pageTitle(title, matches) }],
  })
}

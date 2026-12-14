import { LOCALE_COOKIE, LOCALE_COOKIE_MAX_AGE } from './config'

/** 客户端写语言 cookie；SSR 首屏据此渲染对应语言 */
export function setLocaleCookie(locale: string): void {
  if (typeof document === 'undefined') return
  document.cookie = `${LOCALE_COOKIE}=${encodeURIComponent(locale)}; Path=/; Max-Age=${LOCALE_COOKIE_MAX_AGE}; SameSite=Lax`
}

export function getClientLocaleCookie(): string | null {
  if (typeof document === 'undefined') return null
  const prefix = `${LOCALE_COOKIE}=`
  for (const part of document.cookie.split(';')) {
    const trimmed = part.trim()
    if (trimmed.startsWith(prefix)) {
      return decodeURIComponent(trimmed.slice(prefix.length))
    }
  }
  return null
}

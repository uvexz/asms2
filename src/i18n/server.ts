import { getCookie, getRequestHeaders } from '@tanstack/react-start/server'

import {
  DEFAULT_LOCALE,
  LOCALE_COOKIE,
  localeFromAcceptLanguage,
  normalizeLocale,
} from './config'
import type { Locale } from './config'
import { translateForLocale } from './index'

export type ServerT = (key: string, options?: Record<string, unknown>) => string

/**
 * 服务端请求期语言：先 cookie，再 Accept-Language，最后默认。
 * 在 Better Auth 回调等拿不到请求上下文的地方会抛错，直接回退默认语言。
 */
export function getServerLocale(): Locale {
  try {
    const cookie = getCookie(LOCALE_COOKIE)
    if (cookie) return normalizeLocale(cookie)
    const headers = getRequestHeaders()
    return localeFromAcceptLanguage(headers.get('accept-language'))
  } catch {
    return DEFAULT_LOCALE
  }
}

/** 服务端渲染邮件 / Telegram 文案 */
export function getServerT(locale: Locale): ServerT {
  return (key, options) => translateForLocale(locale, key, options)
}

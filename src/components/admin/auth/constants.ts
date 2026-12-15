import type { ComponentType } from 'react'
import {
  RiFingerprintLine,
  RiGithubLine,
  RiGoogleLine,
  RiLinkM,
  RiMailLine,
} from '@remixicon/react'

import type { TranslationKey } from '#/i18n/types'

export type LoginMethodKind = 'email' | 'google' | 'github' | 'oidc' | 'passkey'

export interface LoginMethodRow {
  id: string
  kind: string
  providerId: string
  displayName: string
  enabled: boolean
  clientId: string | null
  hasSecret: boolean
  issuer: string | null
  scopes: string | null
}

export const METHOD_META: Record<
  LoginMethodKind,
  {
    labelKey: TranslationKey<'admin'>
    icon: ComponentType<{ className?: string }>
    hintKey: TranslationKey<'admin'>
  }
> = {
  email: {
    labelKey: 'authAdmin.methodEmail',
    icon: RiMailLine,
    hintKey: 'authAdmin.hintEmail',
  },
  google: {
    labelKey: 'authAdmin.methodGoogle',
    icon: RiGoogleLine,
    hintKey: 'authAdmin.hintGoogle',
  },
  github: {
    labelKey: 'authAdmin.methodGithub',
    icon: RiGithubLine,
    hintKey: 'authAdmin.hintGithub',
  },
  oidc: {
    labelKey: 'authAdmin.methodOidc',
    icon: RiLinkM,
    hintKey: 'authAdmin.hintOidc',
  },
  passkey: {
    labelKey: 'authAdmin.methodPasskey',
    icon: RiFingerprintLine,
    hintKey: 'authAdmin.hintPasskey',
  },
}

export const METHOD_ORDER: LoginMethodKind[] = [
  'email',
  'google',
  'github',
  'oidc',
  'passkey',
]

export function isOAuth(kind: string) {
  return kind === 'google' || kind === 'github' || kind === 'oidc'
}

export const METHOD_META_BY_KIND = new Map<
  string,
  (typeof METHOD_META)[LoginMethodKind]
>(Object.entries(METHOD_META))

export function methodMeta(kind: string) {
  return METHOD_META_BY_KIND.get(kind) ?? METHOD_META.oidc
}

export function callbackPath(providerId: string) {
  return `/api/auth/callback/${providerId}`
}


/**
 * 展示可直接粘贴到服务商控制台的完整回调地址。
 *
 * 地址以服务端的 BETTER_AUTH_URL 为准(与 Better Auth 实际发出的
 * redirect_uri 一致);未配置时退回当前访问域名,便于本地开发。
 */

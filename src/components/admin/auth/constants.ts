import type { ComponentType } from 'react'
import {
  RiFingerprintLine,
  RiGithubLine,
  RiGoogleLine,
  RiLinkM,
  RiMailLine,
} from '@remixicon/react'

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
  { label: string; icon: ComponentType<{ className?: string }>; hint: string }
> = {
  email: {
    label: '邮箱密码',
    icon: RiMailLine,
    hint: '默认开启，可随时删除或重新添加',
  },
  google: {
    label: 'Google',
    icon: RiGoogleLine,
    hint: '需要 Google OAuth 的 Client ID 与 Client Secret',
  },
  github: {
    label: 'GitHub',
    icon: RiGithubLine,
    hint: '需要 GitHub OAuth App 的 Client ID 与 Client Secret',
  },
  oidc: {
    label: '通用 OIDC',
    icon: RiLinkM,
    hint: '填写 Issuer 和自定义回调标识，可添加多个不同的 OIDC 服务商',
  },
  passkey: {
    label: 'Passkey',
    icon: RiFingerprintLine,
    hint: '使用当前站点域名作为 RP ID，需要 HTTPS 或 localhost',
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

import type {
  adminListProvidersFn,
  adminListWebhooksFn,
} from '#/server/fns/admin'
import type { TranslationKey } from '#/i18n/types'


export type ProvidersResult = Awaited<ReturnType<typeof adminListProvidersFn>>
export type ProviderRow = Extract<ProvidersResult, { ok: true }>['data'][number]
export type WebhooksResult = Awaited<ReturnType<typeof adminListWebhooksFn>>
export type WebhookRow = Extract<WebhooksResult, { ok: true }>['data'][number]

export type DiscoveredDomain = {
  providerDomainId: string
  hostname: string
  status: string
}

export type DiscoveryState = {
  providerId: string
  providerLabel: string
  domains: DiscoveredDomain[]
  selected: string[]
}

export const DOMAIN_STATUS_KEYS: Partial<
  Record<string, TranslationKey<'admin'>>
> = {
  pending: 'providersAdmin.statusPending',
  verified: 'providersAdmin.statusVerified',
  failed: 'providersAdmin.statusFailed',
  disabled: 'providersAdmin.statusDisabled',
}

export const DOMAIN_STATUS_COLOR: Record<string, 'lime' | 'rose' | 'yellow' | 'gray'> =
  {
    pending: 'yellow',
    verified: 'lime',
    failed: 'rose',
    disabled: 'gray',
  }

export type ProviderKind =
  | 'resend'
  | 'unitpost'
  | 'ahasend'
  | 'groundmail'
  | 'mailtrap'
  | 'plunk'
  | 'reloop'
  | 'cloudflare'
  | 'custom'
  | 'vps'

export const PROVIDER_KINDS: {
  id: ProviderKind
  label: string
  labelKey?: TranslationKey<'admin'>
  name: string
  nameKey?: TranslationKey<'admin'>
  keyPlaceholder: string
  keyPlaceholderKey?: TranslationKey<'admin'>
  hintKey: TranslationKey<'admin'>
  /** 需要填写 API Key（默认 true） */
  needsApiKey?: boolean
  needsAccountId?: boolean
  needsBaseUrl?: boolean
  /** 允许填写可选的 API Base URL（默认 true） */
  allowsBaseUrl?: boolean
  /** 是否支持发信（默认 true） */
  canSend?: boolean
  /** 是否支持通过服务商 API 自动发现/创建域名（默认 true） */
  domainApi?: boolean
  /** 新建后跳过自动域名发现（例如需要先同步配置的 VPS Agent） */
  skipAutoDiscover?: boolean
  /** 自定义 API Base URL 提示文案键 */
  baseUrlHintKey?: TranslationKey<'admin'>
}[] = [
  {
    id: 'resend',
    label: 'Resend',
    name: 'Resend',
    keyPlaceholder: 're_...',
    hintKey: 'providersAdmin.hintResend',
  },
  {
    id: 'unitpost',
    label: 'UnitPost',
    name: 'UnitPost',
    keyPlaceholder: 'Paste API Key',
    keyPlaceholderKey: 'providersAdmin.placeholderApiKey',
    hintKey: 'providersAdmin.hintUnitPost',
  },
  {
    id: 'ahasend',
    label: 'AhaSend',
    name: 'AhaSend',
    keyPlaceholder: 'aha-sk-...',
    hintKey: 'providersAdmin.hintAhasend',
    needsAccountId: true,
  },
  {
    id: 'groundmail',
    label: 'Groundmail',
    name: 'Groundmail',
    keyPlaceholder: 'gm_...',
    hintKey: 'providersAdmin.hintGroundmail',
  },
  {
    id: 'mailtrap',
    label: 'Mailtrap',
    name: 'Mailtrap',
    keyPlaceholder: 'Paste Mailtrap API Token',
    keyPlaceholderKey: 'providersAdmin.placeholderMailtrap',
    hintKey: 'providersAdmin.hintMailtrap',
  },
  {
    id: 'plunk',
    label: 'Plunk',
    name: 'Plunk',
    keyPlaceholder: 'sk_...',
    hintKey: 'providersAdmin.hintPlunk',
  },
  {
    id: 'reloop',
    label: 'Reloop',
    name: 'Reloop',
    keyPlaceholder: 'rl_...',
    hintKey: 'providersAdmin.hintReloop',
  },
  {
    id: 'cloudflare',
    label: 'Cloudflare Email Routing',
    name: 'Cloudflare Email Routing',
    keyPlaceholder: '',
    hintKey: 'providersAdmin.hintCloudflare',
    needsApiKey: false,
    allowsBaseUrl: false,
    canSend: false,
    domainApi: false,
  },
  {
    id: 'custom',
    label: 'Resend-compatible',
    labelKey: 'providersAdmin.labelResendCompatible',
    name: 'Custom gateway',
    nameKey: 'providersAdmin.nameCustomGateway',
    keyPlaceholder: 're_...',
    hintKey: 'providersAdmin.hintCustom',
    needsBaseUrl: true,
  },
  {
    id: 'vps',
    label: 'VPS 自建（Go Agent）',
    name: 'VPS 自建（Go Agent）',
    keyPlaceholder: 'Agent API Token',
    hintKey: 'providersAdmin.hintVps',
    needsBaseUrl: true,
    skipAutoDiscover: true,
    baseUrlHintKey: 'providers.vpsBaseUrlHint',
  },
]

export function providerKindMeta(kind: ProviderKind) {
  return PROVIDER_KINDS.find((item) => item.id === kind)
}

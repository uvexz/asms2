import type {
  adminListProvidersFn,
  adminListWebhooksFn,
} from '#/server/fns/admin'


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

export const DOMAIN_STATUS_LABEL: Record<string, string> = {
  pending: '待验证',
  verified: '已验证',
  failed: '验证失败',
  disabled: '已停用',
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
  | 'custom'

export const PROVIDER_KINDS: {
  id: ProviderKind
  label: string
  name: string
  keyPlaceholder: string
  hint: string
  needsAccountId?: boolean
  needsBaseUrl?: boolean
}[] = [
  {
    id: 'resend',
    label: 'Resend',
    name: 'Resend',
    keyPlaceholder: 're_...',
    hint: '发件、收件、域名与 Webhook 全支持；建议只授予发件/收件/域名权限',
  },
  {
    id: 'unitpost',
    label: 'UnitPost',
    name: 'UnitPost',
    keyPlaceholder: '粘贴 API Key',
    hint: '收件需在域名 Receiving 里开启并发布 MX；Webhook 订阅 email.received',
  },
  {
    id: 'ahasend',
    label: 'AhaSend',
    name: 'AhaSend',
    keyPlaceholder: 'aha-sk-...',
    hint: '必须同时填写 Account ID（账号 UUID）；收件在 Routes 里配置',
    needsAccountId: true,
  },
  {
    id: 'groundmail',
    label: 'Groundmail',
    name: 'Groundmail',
    keyPlaceholder: 'gm_...',
    hint: '发信兼容 Resend 字段；入站需在控制台开启并把 MX 指向 mx.groundmail.dev，务必用子域',
  },
  {
    id: 'mailtrap',
    label: 'Mailtrap',
    name: 'Mailtrap',
    keyPlaceholder: '粘贴 Mailtrap API Token',
    hint: '发信走 send.api.mailtrap.io；收件需在 Mailtrap 建 Inbound 收件箱并绑定域名、发布 MX，Webhook 订阅 Inbound Inboxes',
  },
  {
    id: 'plunk',
    label: 'Plunk',
    name: 'Plunk',
    keyPlaceholder: 'sk_...',
    hint: '填 Secret Key（sk_ 开头）。收件需在域名配置入站 MX，并在 Plunk 创建 email.received 工作流将回调指向本站端点；自建实例需填 API Base URL',
  },
  {
    id: 'reloop',
    label: 'Reloop',
    name: 'Reloop',
    keyPlaceholder: 'rl_...',
    hint: '填 API Key（rl_ 开头）。收件需在域名开启 receiving 并配置 Reloop 提供的 MX，同时在 Webhook 订阅 email.received 事件即可接收完整邮件内容',
  },
  {
    id: 'custom',
    label: '兼容 Resend 协议',
    name: '自定义网关',
    keyPlaceholder: 're_...',
    hint: '必须填写 API Base URL，例如 https://mail.example.com',
    needsBaseUrl: true,
  },
]


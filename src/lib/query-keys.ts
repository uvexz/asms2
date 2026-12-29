/**
 * 全站 query key 的唯一来源。
 *
 * 组件里不再写 `['admin', 'webhooks']` 这类裸字面量：拼错不会报错，只会新增一个
 * 永远不会被失效的缓存条目。失效时用 `.all` / 无参形式做前缀匹配。
 */

export type MailFolder =
  'inbox' | 'sent' | 'trash' | 'spam' | 'archive' | 'starred' | 'unread'

export interface MessageListFilters {
  mailboxId?: string
  folder: MailFolder
  q?: string
}

export interface AdminMailboxFilters {
  q: string
  kind: 'all' | 'permanent' | 'temp' | 'agent'
  status: 'all' | 'active' | 'expired' | 'disabled' | 'deleted'
  domainId: string | null
  offset: number
}

export const queryKeys = {
  session: ['session'] as const,
  locale: ['locale'] as const,
  publicSite: ['public-site'] as const,
  publicLoginConfig: ['public-login-config'] as const,
  mailboxes: ['mailboxes'] as const,
  quota: ['quota'] as const,
  uncertainSends: ['uncertain-sends'] as const,
  domains: (kind: 'permanent' | 'temp') => ['domains', kind] as const,

  messages: {
    /** 前缀：命中所有筛选条件 */
    all: ['messages'] as const,
    list: (filters: MessageListFilters) => ['messages', filters] as const,
  },

  message: {
    all: ['message'] as const,
    detail: (id: string) => ['message', id] as const,
    thread: (id: string) => ['message', id, 'thread'] as const,
  },

  apiKeys: ['api-keys'] as const,
  blocklist: ['blocklist'] as const,
  inboundRules: ['inbound-rules'] as const,
  spamFilter: ['spam-filter'] as const,
  spamDecisions: (cursor: string | null) => ['spam-decisions', cursor] as const,
  telegramStatus: ['telegram', 'status'] as const,
  pushStatus: ['push', 'status'] as const,
  ssoAccounts: ['sso-accounts'] as const,

  admin: {
    all: ['admin'] as const,
    overview: ['admin', 'overview'] as const,
    trends: ['admin', 'trends'] as const,
    storage: ['admin', 'storage'] as const,
    users: {
      all: ['admin', 'users'] as const,
      list: (search: string, offset: number) =>
        ['admin', 'users', search, offset] as const,
      log: (id: string) => ['admin', 'users', 'log', id] as const,
    },
    levels: ['admin', 'levels'] as const,
    upgradeCodes: ['admin', 'upgrade-codes'] as const,
    mailboxes: {
      all: ['admin', 'mailboxes'] as const,
      list: (filters: AdminMailboxFilters) =>
        ['admin', 'mailboxes', filters] as const,
    },
    audit: (offset: number) => ['admin', 'audit', offset] as const,
    webhookEvents: (offset: number, status?: string) =>
      ['admin', 'webhook-events', offset, status ?? 'all'] as const,
    unrouted: (offset: number) => ['admin', 'unrouted', offset] as const,
    domains: ['admin', 'domains'] as const,
    providers: ['admin', 'providers'] as const,
    webhooks: ['admin', 'webhooks'] as const,
    site: ['admin', 'site'] as const,
    loginMethods: ['admin', 'login-methods'] as const,
    telegram: ['admin', 'telegram'] as const,
  },
}

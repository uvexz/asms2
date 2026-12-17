/**
 * pushoo 推送通道目录与共享常量。
 *
 * 只放客户端与服务端都能安全引用的元数据；真正的 pushoo 调用与 token
 * 校验在 `src/server/push/*`，不会进入客户端 bundle。
 */

export const PUSH_CHANNEL_IDS = [
  'bark',
  'pushplus',
  'serverchan',
  'dingtalk',
  'wecombot',
  'wecom',
  'feishu',
  'lark',
  'discord',
  'ntfy',
  'pushdeer',
  'wxpusher',
  'qmsg',
  'igot',
  'webhook',
] as const

export type PushChannelId = (typeof PUSH_CHANNEL_IDS)[number]

export const PUSH_SCOPES = ['all', 'temp', 'permanent'] as const
export type PushScope = (typeof PUSH_SCOPES)[number]

/** 每个账号最多配置的 pushoo 通道数 */
export const MAX_PUSH_CHANNELS_PER_USER = 8

/** 测试推送限流：每用户每分钟最多 5 次 */
export const PUSH_TEST_LIMIT = 5
export const PUSH_TEST_WINDOW_MS = 60_000

export function isPushChannelId(value: string): value is PushChannelId {
  return (PUSH_CHANNEL_IDS as readonly string[]).includes(value)
}

export const PUSH_CHANNEL_LABEL_KEYS: Record<PushChannelId, string> = {
  bark: 'bark',
  pushplus: 'pushplus',
  serverchan: 'serverchan',
  dingtalk: 'dingtalk',
  wecombot: 'wecombot',
  wecom: 'wecom',
  feishu: 'feishu',
  lark: 'lark',
  discord: 'discord',
  ntfy: 'ntfy',
  pushdeer: 'pushdeer',
  wxpusher: 'wxpusher',
  qmsg: 'qmsg',
  igot: 'igot',
  webhook: 'webhook',
}

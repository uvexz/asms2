/** 侧栏一次最多加载的邮箱数；临时邮箱无上限，避免无限增长把整页拖垮 */
export const MAILBOX_LIST_LIMIT = 200

/**
 * 等级未配置（连默认等级都不存在）时的能力兜底值。
 * 必须与 `user_level` 对应列默认值保持一致；配额、前缀长度、
 * 新账号发信冷却全部以等级为准，站点配置不再参与兜底。
 */
export const LEVEL_DEFAULTS = {
  permanentMailboxLimit: 5,
  tempCreatePerHour: 20,
  dailySendLimit: 5,
  permanentPrefixMin: 3,
  tempPrefixMin: 8,
  prefixMax: 32,
  newAccountSendCooldownHours: 24,
} as const

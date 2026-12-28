/** 侧栏一次最多加载的邮箱数；别名邮箱无上限，避免无限增长把整页拖垮 */
export const MAILBOX_LIST_LIMIT = 200

/** 邮箱前缀最长长度：全站硬性规定，不提供配置入口 */
export const PREFIX_MAX_LENGTH = 32

/** 主邮箱发件名最长长度（复用 mailbox.display_name 列） */
export const MAILBOX_SENDER_NAME_MAX_LENGTH = 60

/**
 * 等级未配置（连默认等级都不存在）时的能力兜底值。
 * 必须与 `user_level` 对应列默认值保持一致；配额、前缀最短长度、
 * 发件与附件权限全部以等级为准，站点配置不再参与兜底。
 */
export const LEVEL_DEFAULTS = {
  permanentMailboxLimit: 5,
  tempCreatePerHour: 20,
  agentCreatePerHour: 10,
  dailySendLimit: 5,
  permanentPrefixMin: 3,
  tempPrefixMin: 8,
  allowSend: true,
  allowSendAttachments: true,
} as const

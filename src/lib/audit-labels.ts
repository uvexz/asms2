import type { TranslationKey } from '#/i18n/types'

/**
 * 审计动作的翻译键。管理后台的全局日志页与单个用户日志抽屉共用一份，
 * 避免新增 action 后两处标签漂移。
 */
export const AUDIT_ACTION_KEYS: Record<string, TranslationKey<'admin'>> = {
  'webhook.create': 'audit.webhookCreate',
  'webhook.update': 'audit.webhookUpdate',
  'webhook.delete': 'audit.webhookDelete',
  'level.create': 'audit.levelCreate',
  'level.update': 'audit.levelUpdate',
  'level.set_default': 'audit.levelSetDefault',
  'level.delete': 'audit.levelDelete',
  'level.auto_upgrade': 'audit.levelAutoUpgrade',
  'level.redeem_code': 'audit.levelRedeemCode',
  'upgrade_code.create': 'audit.upgradeCodeCreate',
  'upgrade_code.update': 'audit.upgradeCodeUpdate',
  'upgrade_code.delete': 'audit.upgradeCodeDelete',
  'site.update': 'audit.siteUpdate',
  'provider.create': 'audit.providerCreate',
  'provider.update': 'audit.providerUpdate',
  'provider.delete': 'audit.providerDelete',
  'domain.create': 'audit.domainCreate',
  'domain.verify': 'audit.domainVerify',
  'domain.update': 'audit.domainUpdate',
  'domain.delete': 'audit.domainDelete',
  'domain.complaint_disable': 'audit.domainComplaintDisable',
  'mailbox.status': 'audit.mailboxStatus',
  'mailbox.delete': 'audit.mailboxDelete',
  'user.update': 'audit.userUpdate',
  'user.revoke_sessions': 'audit.userRevokeSessions',
  'account.unlink': 'audit.accountUnlink',
  'account.self_delete': 'audit.accountSelfDelete',
  'login_method.create': 'audit.loginMethodCreate',
  'login_method.update': 'audit.loginMethodUpdate',
  'login_method.delete': 'audit.loginMethodDelete',
}

/** 返回翻译键；未知 action 返回 null，调用方回退显示原始 action */
export function auditActionKey(action: string): TranslationKey<'admin'> | null {
  return AUDIT_ACTION_KEYS[action] ?? null
}

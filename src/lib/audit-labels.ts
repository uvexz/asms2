/**
 * 审计动作的翻译键。管理后台的全局日志页与单个用户日志抽屉共用一份，
 * 避免新增 action 后两处标签漂移。
 */
export const AUDIT_ACTION_KEYS: Record<string, string> = {
  'webhook.create': 'admin:audit.webhookCreate',
  'webhook.update': 'admin:audit.webhookUpdate',
  'webhook.delete': 'admin:audit.webhookDelete',
  'level.create': 'admin:audit.levelCreate',
  'level.update': 'admin:audit.levelUpdate',
  'level.set_default': 'admin:audit.levelSetDefault',
  'level.delete': 'admin:audit.levelDelete',
  'level.auto_upgrade': 'admin:audit.levelAutoUpgrade',
  'level.redeem_code': 'admin:audit.levelRedeemCode',
  'upgrade_code.create': 'admin:audit.upgradeCodeCreate',
  'upgrade_code.update': 'admin:audit.upgradeCodeUpdate',
  'upgrade_code.delete': 'admin:audit.upgradeCodeDelete',
  'site.update': 'admin:audit.siteUpdate',
  'provider.create': 'admin:audit.providerCreate',
  'provider.update': 'admin:audit.providerUpdate',
  'provider.delete': 'admin:audit.providerDelete',
  'domain.create': 'admin:audit.domainCreate',
  'domain.verify': 'admin:audit.domainVerify',
  'domain.update': 'admin:audit.domainUpdate',
  'domain.delete': 'admin:audit.domainDelete',
  'domain.complaint_disable': 'admin:audit.domainComplaintDisable',
  'mailbox.status': 'admin:audit.mailboxStatus',
  'mailbox.delete': 'admin:audit.mailboxDelete',
  'user.update': 'admin:audit.userUpdate',
  'user.revoke_sessions': 'admin:audit.userRevokeSessions',
  'account.unlink': 'admin:audit.accountUnlink',
  'account.self_delete': 'admin:audit.accountSelfDelete',
  'login_method.create': 'admin:audit.loginMethodCreate',
  'login_method.update': 'admin:audit.loginMethodUpdate',
  'login_method.delete': 'admin:audit.loginMethodDelete',
}

/** 返回翻译键；未知 action 原样返回，调用方会显示原始 action */
export function auditActionKey(action: string): string {
  return AUDIT_ACTION_KEYS[action] ?? action
}

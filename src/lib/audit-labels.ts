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

/** 兼容旧调用点的中文兜底；新代码请用 `auditActionKey` + t() */
export const AUDIT_ACTION_LABELS: Record<string, string> = {
  'webhook.create': '创建 Webhook',
  'webhook.update': '修改 Webhook',
  'webhook.delete': '删除 Webhook',
  'level.create': '创建等级',
  'level.update': '修改等级',
  'level.set_default': '设为默认等级',
  'level.delete': '删除等级',
  'level.auto_upgrade': '自动升级',
  'level.redeem_code': '兑换升级码',
  'upgrade_code.create': '创建升级码',
  'upgrade_code.update': '修改升级码',
  'upgrade_code.delete': '删除升级码',
  'site.update': '修改站点配置',
  'provider.create': '创建服务商',
  'provider.update': '修改服务商',
  'provider.delete': '删除服务商',
  'domain.create': '添加域名',
  'domain.verify': '验证域名',
  'domain.update': '修改域名',
  'domain.delete': '删除域名',
  'domain.complaint_disable': '投诉超限自动停发',
  'mailbox.status': '修改邮箱状态',
  'mailbox.delete': '删除邮箱',
  'user.update': '修改用户',
  'user.revoke_sessions': '强制用户下线',
  'account.unlink': '解绑登录方式',
  'account.self_delete': '注销账号',
  'login_method.create': '添加登录方式',
  'login_method.update': '修改登录方式',
  'login_method.delete': '删除登录方式',
}

export function auditActionLabel(action: string): string {
  return AUDIT_ACTION_LABELS[action] ?? action
}

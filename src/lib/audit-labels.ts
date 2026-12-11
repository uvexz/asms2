/**
 * 审计动作的中文名。管理后台的全局日志页与单个用户日志抽屉共用一份，
 * 避免新增 action 后两处标签漂移。
 */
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

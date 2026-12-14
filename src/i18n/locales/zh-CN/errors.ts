import type { ErrorsResource } from '../en/errors'

export const errors = {
  generic: '出错了，请稍后重试',
  internal: '服务器内部错误，请稍后重试',
  unauthorized: '尚未登录或登录状态已失效',
  forbidden: '没有权限执行该操作',
  validation_failed: '提交的信息不合法',
  not_found: '请求的资源不存在',
  conflict: '该操作与当前状态冲突',
  mailbox_limit_reached: '邮箱数量已达当前等级上限',
  address_taken: '该地址已被占用',
  quota_exceeded: '配额已用完，请稍后重试',
  rate_limited: '操作过于频繁，请稍后再试',
  provider_error: '服务商返回错误',
  provider_retryable: '服务商暂时不可用，请重试',
  send_uncertain: '发送结果未知，请先到服务商后台核对后再重发',
  not_implemented: '暂不支持该功能',
} satisfies ErrorsResource

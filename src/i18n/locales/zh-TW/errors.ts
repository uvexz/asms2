import type { ErrorsResource } from '../en/errors'

export const errors = {
  generic: '發生錯誤，請稍後重試',
  internal: '伺服器內部錯誤，請稍後重試',
  unauthorized: '尚未登入或登入狀態已失效',
  forbidden: '沒有權限執行此操作',
  validation_failed: '提交的資訊不合法',
  not_found: '請求的資源不存在',
  conflict: '此操作與目前狀態衝突',
  mailbox_limit_reached: '郵箱數量已達目前等級上限',
  address_taken: '此地址已被佔用',
  quota_exceeded: '配額已用完，請稍後重試',
  rate_limited: '操作過於頻繁，請稍後再試',
  provider_error: '服務商傳回錯誤',
  provider_retryable: '服務商暫時無法使用，請重試',
  send_uncertain: '傳送結果未知，請先到服務商後台核對後再重送',
  not_implemented: '暫不支援此功能',
} satisfies ErrorsResource

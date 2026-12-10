import type { ReactNode } from 'react'

import { Chip } from '#/components/base/badges/chip'
import type { ChipColor } from '#/components/base/badges/chip'

export interface Field {
  name: string
  type: string
  required?: boolean
  description: string
}

export function FieldTable({ fields }: { fields: Field[] }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-border-table">
      <table className="min-w-full text-start">
        <thead className="bg-background-secondary-default">
          <tr className="border-b border-separator-border">
            <th
              scope="col"
              className="px-3 py-2 text-start text-caption-1-semibold text-text-secondary"
            >
              字段
            </th>
            <th
              scope="col"
              className="px-3 py-2 text-start text-caption-1-semibold text-text-secondary"
            >
              类型
            </th>
            <th
              scope="col"
              className="px-3 py-2 text-start text-caption-1-semibold text-text-secondary"
            >
              说明
            </th>
          </tr>
        </thead>
        <tbody>
          {fields.map((field) => (
            <tr
              key={field.name}
              className="border-b border-separator-border last:border-b-0"
            >
              <td className="whitespace-nowrap px-3 py-2 align-top">
                <code
                  className="font-mono text-caption-1-medium text-text-primary"
                  dir="ltr"
                >
                  {field.name}
                </code>
                {field.required ? (
                  <span className="ms-1 text-caption-1-regular text-text-error-primary">
                    *
                  </span>
                ) : null}
              </td>
              <td className="whitespace-nowrap px-3 py-2 align-top text-caption-1-regular text-text-tertiary">
                {field.type}
              </td>
              <td className="px-3 py-2 align-top text-caption-1-regular text-text-secondary">
                {field.description}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function EndpointCard({
  method,
  path,
  summary,
  children,
}: {
  method: 'GET' | 'POST'
  path: string
  summary: string
  children: ReactNode
}) {
  const color: ChipColor = method === 'GET' ? 'lime' : 'blue'
  return (
    <div className="rounded-2xl border border-border-button-default">
      <div className="flex flex-wrap items-center gap-2 border-b border-separator-border px-3 py-2.5">
        <Chip color={color} variant="caption">
          {method}
        </Chip>
        <code
          className="font-mono text-body-medium text-text-primary"
          dir="ltr"
        >
          {path}
        </code>
        <span className="text-caption-1-regular text-text-tertiary">
          {summary}
        </span>
      </div>
      <div className="flex flex-col gap-3 p-3 sm:p-4">{children}</div>
    </div>
  )
}

export function SubHeading({ children }: { children: ReactNode }) {
  return (
    <p className="text-caption-1-semibold text-text-secondary">{children}</p>
  )
}

export const ERROR_ROWS: {
  code: string
  status: string
  description: string
}[] = [
  { code: 'unauthorized', status: '401', description: '缺少或无效的 API Key' },
  {
    code: 'forbidden',
    status: '403',
    description: '越权、账号被封禁、邮箱未验证、Key 绑定了单邮箱',
  },
  {
    code: 'validation_failed',
    status: '400',
    description: '参数不合法:前缀过短、域名不可用等',
  },
  {
    code: 'not_found',
    status: '404',
    description: '邮箱或邮件不存在,临时邮箱已失效',
  },
  {
    code: 'address_taken',
    status: '409',
    description: '地址被占用,或仍在删除后的冷却期',
  },
  {
    code: 'mailbox_limit_reached',
    status: '409',
    description: '长期邮箱达到账号上限',
  },
  { code: 'quota_exceeded', status: '429', description: '当日发件额度已用完' },
  {
    code: 'rate_limited',
    status: '429',
    description: '请求或临时邮箱创建过于频繁',
  },
  { code: 'provider_error', status: '502', description: '发信服务商调用失败' },
  {
    code: 'provider_retryable',
    status: '503',
    description: '服务商明确未受理,可用同一幂等键重试',
  },
  {
    code: 'send_uncertain',
    status: '503',
    description: '服务商可能已受理,先核对后台,不要换新幂等键重发',
  },
  { code: 'conflict', status: '409', description: '幂等键已用于另一份内容' },
  {
    code: 'not_implemented',
    status: '501',
    description: '服务商能力未接入',
  },
  { code: 'internal', status: '500', description: '未预期错误' },
]

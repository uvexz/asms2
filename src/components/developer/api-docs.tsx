import type { ReactNode } from 'react'

import { Chip } from '#/components/base/badges/chip'
import type { ChipColor } from '#/components/base/badges/chip'
import { PageSection } from '#/components/admin/ui'
import { CodeBlock } from '#/components/developer/code-block'

interface Field {
  name: string
  type: string
  required?: boolean
  description: string
}

function FieldTable({ fields }: { fields: Field[] }) {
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

function EndpointCard({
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

function SubHeading({ children }: { children: ReactNode }) {
  return (
    <p className="text-caption-1-semibold text-text-secondary">{children}</p>
  )
}

const ERROR_ROWS: { code: string; status: string; description: string }[] = [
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

export function ApiDocsSection({ baseUrl }: { baseUrl: string }) {
  const origin = baseUrl || 'https://your-domain'
  const authExample = `curl "${origin}/api/v1/mailboxes?offset=0" \\
  -H "x-api-key: $ASMS_API_KEY"`

  return (
    <PageSection
      title="API 文档"
      description="面向脚本与第三方集成的 REST 接口。面板自身走 server function,不经过这里"
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <SubHeading>基础地址</SubHeading>
          <div className="flex flex-wrap items-center gap-2">
            <code
              className="break-all rounded-md border border-border-button-default bg-background-secondary-default px-2 py-1 font-mono text-caption-1-medium text-text-primary"
              dir="ltr"
            >
              {origin}
            </code>
            <span className="text-caption-1-regular text-text-tertiary">
              所有接口都以 /api/v1 开头
            </span>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <SubHeading>鉴权</SubHeading>
          <p className="text-caption-1-regular text-text-secondary">
            请求头二选一。每个 Key 默认限流 120 次/分钟;Key
            存哈希,服务端不回显明文。
          </p>
          <CodeBlock
            label="http"
            code={`x-api-key: $ASMS_API_KEY
Authorization: Bearer $ASMS_API_KEY`}
          />
          <CodeBlock label="shell" code={authExample} />
          <p className="text-caption-1-regular text-text-tertiary">
            Key 绑定 metadata.mailboxId
            后,只能操作该邮箱:列邮件、列邮箱都只看得到它,
            并且不能再新建邮箱或别名。
          </p>
        </div>

        <div className="flex flex-col gap-3">
          <SubHeading>接口一览</SubHeading>

          <EndpointCard
            method="GET"
            path="/api/v1/mailboxes"
            summary="列出自己的邮箱"
          >
            <FieldTable
              fields={[
                {
                  name: 'offset',
                  type: 'number',
                  description: '从 0 开始的偏移量;单页最多 200 条',
                },
              ]}
            />
            <CodeBlock
              label="response"
              code={`{
  "ok": true,
  "data": [
    {
      "id": "mb_xxx",
      "address": "hello@mail.example.com",
      "kind": "permanent",
      "status": "active",
      "expiresAt": null,
      "retained": false,
      "unreadCount": 2
    }
  ]
}`}
            />
          </EndpointCard>

          <EndpointCard
            method="POST"
            path="/api/v1/mailboxes"
            summary="新建邮箱"
          >
            <FieldTable
              fields={[
                {
                  name: 'kind',
                  type: '"permanent" | "temp"',
                  description: '缺省为 permanent',
                },
                {
                  name: 'localPart',
                  type: 'string',
                  required: true,
                  description: '邮箱前缀,只允许小写字母和数字',
                },
                {
                  name: 'domainId',
                  type: 'string',
                  description: '可选;站点允许选择域名时生效',
                },
                {
                  name: 'displayName',
                  type: 'string',
                  description: '可选,最长 60 个字符',
                },
              ]}
            />
            <CodeBlock
              label="shell"
              code={`curl -X POST "${origin}/api/v1/mailboxes" \\
  -H "x-api-key: $ASMS_API_KEY" \\
  -H "content-type: application/json" \\
  -d '{"kind":"temp","localPart":"hello1234"}'`}
            />
            <p className="text-caption-1-regular text-text-tertiary">
              前缀长度:长期邮箱至少 3 位、临时邮箱至少 8
              位,上限取站点配置。域名必须已验证、开启接收,并对该类型开启「允许新建」。
            </p>
          </EndpointCard>

          <EndpointCard
            method="GET"
            path="/api/v1/messages"
            summary="读取邮件列表或详情"
          >
            <FieldTable
              fields={[
                {
                  name: 'id',
                  type: 'string',
                  description: '传了则返回单封详情(含正文与附件元数据)',
                },
                {
                  name: 'folder',
                  type: 'string',
                  description: 'inbox(默认)/ sent / trash / spam / archive',
                },
                {
                  name: 'mailboxId',
                  type: 'string',
                  description: '限定邮箱;Key 绑定邮箱时自动使用',
                },
                {
                  name: 'q',
                  type: 'string',
                  description: '按主题或发件人模糊匹配',
                },
                {
                  name: 'cursor',
                  type: 'string',
                  description: '上一页返回的 nextCursor',
                },
                {
                  name: 'limit',
                  type: 'number',
                  description: '1–50,默认 30',
                },
              ]}
            />
            <CodeBlock
              label="response"
              code={`{
  "ok": true,
  "data": {
    "items": [
      {
        "id": "msg_x",
        "mailboxAddress": "hello@mail.example.com",
        "direction": "inbound",
        "fromAddress": "alice@example.com",
        "subject": "Hi",
        "snippet": "...",
        "isRead": false,
        "hasAttachments": false,
        "receivedAt": 1795012419000
      }
    ],
    "nextCursor": null
  }
}`}
            />
          </EndpointCard>

          <EndpointCard method="POST" path="/api/v1/send" summary="发送邮件">
            <FieldTable
              fields={[
                {
                  name: 'fromMailboxId',
                  type: 'string',
                  description: '必须是自己的邮箱;Key 绑定了邮箱时可省略',
                },
                {
                  name: 'to',
                  type: 'string | string[]',
                  required: true,
                  description: '收件人;to + cc + bcc 去重后合计最多 20 个',
                },
                {
                  name: 'cc / bcc',
                  type: 'string | string[]',
                  description: '可选抄送、密送',
                },
                {
                  name: 'subject',
                  type: 'string',
                  description: '为空时使用「(无主题)」',
                },
                {
                  name: 'text / html',
                  type: 'string',
                  description: '至少一个;传了 html 就以 HTML 为准',
                },
                {
                  name: 'attachments',
                  type: 'array',
                  description:
                    '最多 3 个,单封合计不超过 10MB,content 为 base64',
                },
                {
                  name: 'idempotencyKey',
                  type: 'string',
                  description: '重试同一封邮件时必须复用',
                },
              ]}
            />
            <CodeBlock
              label="shell"
              code={`curl -X POST "${origin}/api/v1/send" \\
  -H "x-api-key: $ASMS_API_KEY" \\
  -H "content-type: application/json" \\
  -d '{
    "fromMailboxId": "mb_xxx",
    "to": ["alice@example.com"],
    "subject": "Hello",
    "text": "纯文本正文"
  }'`}
            />
            <p className="text-caption-1-regular text-text-tertiary">
              临时邮箱默认不能发信。每日发件配额按站点时区零点重置,超额返回
              429。
            </p>
          </EndpointCard>

          <EndpointCard method="GET" path="/api/v1/send" summary="查询发送状态">
            <FieldTable
              fields={[
                {
                  name: 'idempotencyKey',
                  type: 'string',
                  required: true,
                  description: '发信时使用的幂等键',
                },
                {
                  name: 'fromMailboxId',
                  type: 'string',
                  required: true,
                  description: '发信邮箱;Key 绑定邮箱时可省略',
                },
              ]}
            />
            <p className="text-caption-1-regular text-text-tertiary">
              返回 status:pending / processing / submitted / succeeded / failed
              / uncertain。uncertain 表示服务商可能已受理,不要用新幂等键重发。
            </p>
          </EndpointCard>

          <EndpointCard
            method="POST"
            path="/api/v1/aliases"
            summary="addy.io 兼容,创建临时别名"
          >
            <p className="text-caption-1-regular text-text-secondary">
              Bitwarden 的 Addy.io
              集成会调用这个接口。它等价于用随机前缀创建一个临时邮箱, 返回值按
              addy.io 格式放在 data.email。详见上方 Bitwarden 配置。
            </p>
            <FieldTable
              fields={[
                {
                  name: 'domain',
                  type: 'string',
                  description:
                    '可选。必须开启临时邮箱创建;缺省时使用站点默认临时域',
                },
                {
                  name: 'description',
                  type: 'string',
                  description: '可选,最长 200 字符;Bitwarden 会传来源站点',
                },
              ]}
            />
            <CodeBlock
              label="shell"
              code={`curl -X POST "${origin}/api/v1/aliases" \\
  -H "Authorization: Bearer $ASMS_API_KEY" \\
  -H "content-type: application/json" \\
  -d '{"domain":"mail.example.com","description":"Bitwarden (github.com)"}'`}
            />
          </EndpointCard>
        </div>

        <div className="flex flex-col gap-2">
          <SubHeading>错误码</SubHeading>
          <p className="text-caption-1-regular text-text-secondary">
            出错时统一返回如下结构。addy.io 兼容接口还会额外带一个顶层 message
            字段。
          </p>
          <CodeBlock
            label="response"
            code={`{
  "ok": false,
  "error": {
    "code": "quota_exceeded",
    "message": "今日发件额度已用完(5 封/天)"
  }
}`}
          />
          <div className="overflow-x-auto rounded-xl border border-border-table">
            <table className="min-w-full text-start">
              <thead className="bg-background-secondary-default">
                <tr className="border-b border-separator-border">
                  <th
                    scope="col"
                    className="px-3 py-2 text-start text-caption-1-semibold text-text-secondary"
                  >
                    code
                  </th>
                  <th
                    scope="col"
                    className="px-3 py-2 text-start text-caption-1-semibold text-text-secondary"
                  >
                    HTTP
                  </th>
                  <th
                    scope="col"
                    className="px-3 py-2 text-start text-caption-1-semibold text-text-secondary"
                  >
                    场景
                  </th>
                </tr>
              </thead>
              <tbody>
                {ERROR_ROWS.map((row) => (
                  <tr
                    key={row.code}
                    className="border-b border-separator-border last:border-b-0"
                  >
                    <td className="whitespace-nowrap px-3 py-2 align-top">
                      <code
                        className="font-mono text-caption-1-medium text-text-primary"
                        dir="ltr"
                      >
                        {row.code}
                      </code>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 align-top text-caption-1-regular text-text-tertiary">
                      {row.status}
                    </td>
                    <td className="px-3 py-2 align-top text-caption-1-regular text-text-secondary">
                      {row.description}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <SubHeading>收件 Webhook</SubHeading>
          <p className="text-caption-1-regular text-text-secondary">
            由服务商调用,不使用 API Key:
            <code
              className="mx-1 rounded bg-background-tertiary-default px-1 py-0.5 font-mono text-caption-1-medium text-text-primary"
              dir="ltr"
            >
              POST /api/webhooks/&#123;provider&#125;/&#123;endpointId&#125;
            </code>
            。验签失败返回 401,可恢复错误返回 5xx 让服务商重试。
          </p>
        </div>
      </div>
    </PageSection>
  )
}

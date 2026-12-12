import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  RiArrowRightLine,
  RiFileCopyLine,
  RiKey2Line,
  RiShieldCheckLine,
} from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import { ErrorState } from '#/components/application/errors/error-state'
import { PageSection } from '#/components/application/ui/page-section'
import { domainsQuery } from '#/lib/api'
import { CodeBlock } from '#/components/developer/code-block'

function StepRow({
  step,
  title,
  children,
}: {
  step: number
  title: string
  children: ReactNode
}) {
  return (
    <li className="flex gap-3">
      <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-accent-100 text-caption-1-semibold text-accent-700">
        {step}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-body-medium text-text-primary">{title}</p>
        <div className="mt-1 flex flex-col gap-2 text-caption-1-regular text-text-secondary">
          {children}
        </div>
      </div>
    </li>
  )
}

function ttlLabel(minutes: number): string {
  if (minutes % 60 === 0) return `${minutes / 60} 小时`
  return `${minutes} 分钟`
}

export function AddyIntegrationSection({
  baseUrl,
  tempTtlMinutes,
  allowDomainChoice,
}: {
  baseUrl: string
  tempTtlMinutes: number
  allowDomainChoice: boolean
}) {
  const domains = useQuery(domainsQuery('temp'))
  const allDomains = domains.data ?? []
  // 站点关闭域名选择时接口也只接受默认别名域,页面上不要展示会失败的其他域名。
  // 站点关闭域名选择时接口只接受 resolveDomain 选出的默认域(排序后的第一个)。
  const list = allowDomainChoice ? allDomains : allDomains.slice(0, 1)
  const recommended = list.find((item) => item.isDefaultTemp) ?? list.at(0)
  const endpoint = `${baseUrl || 'https://your-domain'}/api/v1/aliases`

  async function copy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(`已复制${label}`)
    } catch {
      toast.error('复制失败,请手动选择')
    }
  }

  return (
    <PageSection
      title="Bitwarden · addy.io 兼容"
      description="在 Bitwarden 的「生成器 → 用户名 → 转发邮箱别名」中选择 Addy.io,即可直接创建本站别名邮箱,无需离开密码管理器"
    >
      <div className="flex flex-col gap-4">
        <div className="rounded-xl border border-accent-200 bg-accent-50 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <RiShieldCheckLine className="size-4 text-accent-700" aria-hidden />
            <span className="text-body-medium text-accent-900">
              兼容 addy.io 的创建别名接口
            </span>
            <code
              className="rounded bg-accent-100 px-1.5 py-0.5 font-mono text-caption-1-medium text-accent-800"
              dir="ltr"
            >
              POST /api/v1/aliases
            </code>
          </div>
          <p className="mt-1 text-caption-1-regular text-accent-800">
            本站不做邮件转发:Bitwarden 生成的是
            <strong className="text-caption-1-semibold">别名邮箱</strong>
            ,收到的邮件会出现在本站邮箱列表里。创建后 {ttlLabel(tempTtlMinutes)}
            考察期内收到任意一封邮件即永久保留;超时未收到来信则自动失效。
          </p>
        </div>

        <ol className="flex flex-col gap-4">
          <StepRow step={1} title="在 Bitwarden 打开生成器">
            <p>
              进入任意登录项的「生成器」,用户名类型选择
              <span className="text-text-primary">转发邮箱别名</span>,服务选择
              <span className="text-text-primary">Addy.io</span>。
            </p>
          </StepRow>

          <StepRow step={2} title="填写自托管服务 URL">
            <p>
              填入本站地址,Bitwarden 会自动拼接
              /api/v1/aliases。结尾不要带斜杠。
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <code
                className="break-all rounded-md border border-border-button-default bg-background-secondary-default px-2 py-1 font-mono text-caption-1-medium text-text-primary"
                dir="ltr"
              >
                {baseUrl || 'https://your-domain'}
              </code>
              <Button
                size="xs"
                variant="secondary"
                leadingIcon={RiFileCopyLine}
                onClick={() =>
                  void copy(baseUrl || 'https://your-domain', '服务地址')
                }
              >
                复制
              </Button>
            </div>
          </StepRow>

          <StepRow step={3} title="填入 API Key">
            <p>
              使用上方创建的 API Key。若 Key
              绑定到单个邮箱,则不能再创建新邮箱,请创建一个未绑定邮箱的 Key。
            </p>
            <div className="flex items-center gap-2 text-text-tertiary">
              <RiKey2Line className="size-4" aria-hidden />
              <span>Bitwarden 会以 Authorization: Bearer &lt;key&gt; 调用</span>
            </div>
          </StepRow>

          <StepRow step={4} title="填写邮箱域名">
            <p>
              必须使用本站已开启「允许创建别名邮箱」的域名。Bitwarden
              每次生成都会在该域名下创建随机前缀地址。
            </p>
            {allowDomainChoice ? null : (
              <p>站点已关闭域名选择,这里只显示默认别名域。</p>
            )}
            {domains.isLoading ? (
              <div className="flex items-center gap-2 text-text-tertiary">
                <Spinner className="size-4" /> 读取可用域名...
              </div>
            ) : null}
            {domains.isError ? (
              <ErrorState
                compact
                error={domains.error}
                onRetry={() => void domains.refetch()}
                className="py-2"
              />
            ) : null}
            {!domains.isLoading && !domains.isError && list.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border-button-default px-3 py-2 text-text-tertiary">
                当前没有可用于创建别名邮箱的域名,请联系管理员开启。
              </p>
            ) : null}
            {list.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {list.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void copy(item.hostname, '域名')}
                    className="group inline-flex items-center gap-1.5 rounded-full border border-border-button-default bg-background-secondary-default px-2.5 py-1 transition-colors hover:bg-background-secondary-hover"
                  >
                    <span
                      className="font-mono text-caption-1-medium text-text-primary"
                      dir="ltr"
                    >
                      {item.hostname}
                    </span>
                    {recommended?.id === item.id ? (
                      <Chip color="lime" variant="caption">
                        推荐
                      </Chip>
                    ) : null}
                    <RiFileCopyLine
                      className="size-3.5 text-foreground-icon-tertiary group-hover:text-foreground-icon-primary"
                      aria-hidden
                    />
                  </button>
                ))}
              </div>
            ) : null}
            {recommended ? (
              <div className="flex flex-wrap items-center gap-2">
                <span>推荐填写:</span>
                <code
                  className="rounded bg-background-tertiary-default px-1.5 py-0.5 font-mono text-caption-1-medium text-text-primary"
                  dir="ltr"
                >
                  {recommended.hostname}
                </code>
                <RiArrowRightLine
                  className="size-3.5 text-foreground-icon-tertiary"
                  aria-hidden
                />
                <span>生成后地址形如 xxxx@{recommended.hostname}</span>
              </div>
            ) : null}
          </StepRow>
        </ol>

        <div className="flex flex-col gap-3">
          <p className="text-caption-1-semibold text-text-secondary">
            接口示例
          </p>
          <CodeBlock
            label="http"
            code={`POST ${endpoint}
Authorization: Bearer $ASMS_API_KEY
Content-Type: application/json

{
  "domain": "${recommended?.hostname ?? 'mail.example.com'}",
  "description": "Bitwarden (github.com)"
}`}
          />
          <CodeBlock
            label="201 Created"
            code={`{
  "data": {
    "id": "mb_xxx",
    "email": "liuxiang1998@${recommended?.hostname ?? 'mail.example.com'}",
    "description": "Bitwarden (github.com)",
    "domain": "${recommended?.hostname ?? 'mail.example.com'}",
    "active": true,
    "created_at": "...",
    "expires_at": "...",
    "retained": false
  }
}`}
          />
        </div>
      </div>
    </PageSection>
  )
}

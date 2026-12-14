import { createFileRoute } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'

import { Spinner } from '#/components/base/spinner/spinner'
import { ErrorState } from '#/components/application/errors/error-state'
import { StatTile, PageSection } from '#/components/admin/ui'
import { adminOverviewFn, adminTrendsFn } from '#/server/fns/admin'
import {
  DailyVolumeChart,
  ProviderFailureBars,
} from '#/components/admin/charts'
import { unwrap } from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'
import { pageHead } from '#/lib/page-title'

export const Route = createFileRoute('/admin/')({
  head: pageHead('管理概览 · 管理后台'),
  component: AdminOverview,
})

function AdminOverview() {
  const query = useQuery({
    queryKey: queryKeys.admin.overview,
    queryFn: async () => unwrap(await adminOverviewFn()),
    staleTime: 5_000,
  })
  const trends = useQuery({
    queryKey: queryKeys.admin.trends,
    queryFn: async () => unwrap(await adminTrendsFn()),
    staleTime: 60_000,
  })

  if (query.isLoading) {
    return (
      <div className="flex justify-center py-16">
        <Spinner className="size-6" />
      </div>
    )
  }

  if (query.isError) {
    return (
      <ErrorState
        error={query.error}
        title="概览加载失败"
        onRetry={() => void query.refetch()}
      />
    )
  }

  const data = query.data

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-title-2-medium text-text-primary">管理概览</h2>
        <p className="mt-1 text-body-regular text-text-secondary">
          查看站点当前运营数据与待处理异常
        </p>
      </div>

      <div className="grid auto-rows-fr grid-cols-2 gap-3 xl:grid-cols-5">
        <StatTile label="用户" value={data?.users ?? 0} />
        <StatTile
          label="邮箱"
          value={data?.mailboxes ?? 0}
          hint="当前有效邮箱（不含已删除）"
        />
        <StatTile label="邮件总数" value={data?.messages ?? 0} />
        <StatTile label="已发送" value={data?.outbound ?? 0} />
        <StatTile
          className="col-span-2 xl:col-span-1"
          label="收信通知失败"
          value={data?.failedWebhooks ?? 0}
          hint="建议前往系统日志排查"
        />
      </div>

      {trends.data ? (
        <div className="grid gap-5 xl:grid-cols-2">
          <PageSection
            title="近 14 天收发量"
            description="按站点时区分日；红条表示当天有投诉"
          >
            <DailyVolumeChart days={trends.data.days} />
          </PageSection>
          <PageSection
            title="服务商发件失败率"
            description="近 14 天退信、失败、抑制占比；超过 5% 标红"
          >
            <ProviderFailureBars providers={trends.data.providers} />
          </PageSection>
        </div>
      ) : trends.isError ? (
        <ErrorState
          compact
          error={trends.error}
          title="趋势数据加载失败"
          onRetry={() => void trends.refetch()}
        />
      ) : null}

      <div className="rounded-3xl border border-border-button-default bg-background-primary-default p-4 sm:p-5">
        <h3 className="text-headline-medium text-text-primary">初始化指引</h3>
        <ol className="mt-3 flex flex-col gap-2 text-body-regular text-text-secondary">
          <li>
            1. 在「发信服务」中添加 Resend / UnitPost / AhaSend
            等邮件服务商的密钥，打通基础收发能力。
          </li>
          <li>
            2. 在「域名管理」中添加用于收发的域名，按提示在 DNS
            服务商处配置解析记录并完成验证。
          </li>
          <li>
            3. 在「发信服务」中创建收件 Webhook
            端点，将生成的地址与签名密钥配置到服务商后台以接收来信。
          </li>
          <li>
            4.
            在「站点信息」中确认新用户注册与别名邮箱有效期，在「用户等级」中配置配额与能力。
          </li>
        </ol>
      </div>
    </div>
  )
}

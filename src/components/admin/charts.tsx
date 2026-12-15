/** 零依赖 SVG 图表：管理概览用，数据量小（14 天 / 少量服务商） */

import { useTranslation } from 'react-i18next'

/**
 * 图表配色走 BoardUI 的 chart-* 语义 token（`--color-chart-1…9`），
 * 不用原始色板：色板重调时图表跟着变，暗色模式也自动翻转。
 *   chart-6 = blue，chart-7 = emerald，chart-3 = pink（最接近告警色的一个）。
 *
 * 必须写成完整类名：Tailwind v4 靠扫描源码里的静态字符串生成 CSS，
 * `fill-${token}` 这种拼接不会被识别，对应的工具类根本不会生成。
 */
const SERIES = {
  inbound: { fill: 'fill-chart-6', bg: 'bg-chart-6' },
  outbound: { fill: 'fill-chart-7', bg: 'bg-chart-7' },
  complained: { fill: 'fill-chart-3', bg: 'bg-chart-3' },
} as const

export interface DayPoint {
  day: string
  inbound: number
  outbound: number
  complained: number
}

export function DailyVolumeChart({ days }: { days: DayPoint[] }) {
  const { t } = useTranslation('admin')
  const max = Math.max(1, ...days.map((d) => d.inbound + d.outbound))
  const h = 140
  const bw = 100 / days.length
  return (
    <div className="flex flex-col gap-2">
      <svg viewBox={`0 0 100 ${h}`} preserveAspectRatio="none" className="h-40 w-full" role="img" aria-label={t('charts.dailyAria')}>
        {days.map((d, i) => {
          const ih = (d.inbound / max) * (h - 4)
          const oh = (d.outbound / max) * (h - 4)
          const x = i * bw + bw * 0.15
          const w = bw * 0.7
          return (
            <g key={d.day}>
              <title>{`${d.day}: ${t('charts.inbound')} ${d.inbound}, ${t('charts.outbound')} ${d.outbound}${d.complained ? `, ${t('charts.complained')} ${d.complained}` : ''}`}</title>
              <rect x={x} y={h - ih} width={w} height={ih} className={SERIES.inbound.fill} />
              <rect x={x} y={h - ih - oh} width={w} height={oh} className={SERIES.outbound.fill} />
              {d.complained > 0 ? <rect x={x} y={0} width={w} height={2} className={SERIES.complained.fill} /> : null}
            </g>
          )
        })}
      </svg>
      <div className="flex justify-between text-caption-2-regular text-text-tertiary">
        <span>{days[0]?.day.slice(5)}</span>
        <span className="flex gap-3">
          <span><i className={`me-1 inline-block size-2 rounded-sm ${SERIES.inbound.bg}`} />{t('charts.inbound')}</span>
          <span><i className={`me-1 inline-block size-2 rounded-sm ${SERIES.outbound.bg}`} />{t('charts.outbound')}</span>
          <span><i className={`me-1 inline-block size-2 rounded-sm ${SERIES.complained.bg}`} />{t('charts.complained')}</span>
        </span>
        <span>{days.at(-1)?.day.slice(5)}</span>
      </div>
    </div>
  )
}

export function ProviderFailureBars({
  providers,
}: {
  providers: { label: string; sent: number; failed: number; failRate: number }[]
}) {
  const { t } = useTranslation('admin')
  if (providers.length === 0) {
    return (
      <p className="text-caption-1-regular text-text-tertiary">
        {t('charts.noSend')}
      </p>
    )
  }
  return (
    <div className="flex flex-col gap-2">
      {providers.map((p) => (
        <div key={p.label} className="flex items-center gap-3 text-caption-1-regular">
          <span className="w-32 shrink-0 truncate text-text-secondary">{p.label}</span>
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-background-tertiary-default">
            <div
              className={
                p.failRate > 0.05
                  ? `h-full ${SERIES.complained.bg}`
                  : `h-full ${SERIES.outbound.bg}`
              }
              style={{ width: `${Math.max(p.failRate * 100, p.failed ? 2 : 0)}%` }}
            />
          </div>
          <span className="w-28 shrink-0 text-end text-text-tertiary">
            {t('charts.failRate', {
              rate: (p.failRate * 100).toFixed(1),
              failed: p.failed,
              sent: p.sent,
            })}
          </span>
        </div>
      ))}
    </div>
  )
}

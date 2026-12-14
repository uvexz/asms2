import { RiErrorWarningLine, RiShieldCheckLine } from '@remixicon/react'
import { useTranslation } from 'react-i18next'

import { Spinner } from '#/components/base/spinner/spinner'
import type { PowStatus } from '#/lib/pow-client'
import { cx } from '#/utils/cx'

/**
 * 认证页右下角的轻提示：人机校验在后台自动完成，不需要用户操作，
 * 这里只说明它在进行、已通过，或失败了可以重试。
 *
 * 固定在右下角而不是插进表单：它和用户填的内容没有关系，摆在提交按钮
 * 旁边会让人误以为它挡着提交。整块 `pointer-events-none`，只有失败时的
 * 「重试」可点，右下角本来没有别的操作，也不会被它挡住。
 */
export function PowHint({
  status,
  onRetry,
}: {
  status: PowStatus
  onRetry: () => void
}) {
  const { t } = useTranslation(['auth', 'common'])
  if (status === 'idle' || status === 'disabled') return null

  const failed = status === 'error'

  return (
    <div
      role="status"
      aria-live="polite"
      className={cx(
        'pointer-events-none fixed end-4 bottom-4 z-20 flex max-w-[calc(100vw-2rem)] items-center gap-1.5 rounded-full border bg-background-primary-default px-3 py-1.5 text-caption-1-regular shadow-lg',
        failed
          ? 'border-border-error-default text-text-error-primary'
          : 'border-border-button-default text-text-tertiary',
      )}
    >
      {status === 'solving' ? (
        <>
          <Spinner size="xs" aria-hidden />
          <span>{t('pow.solving')}</span>
        </>
      ) : status === 'ready' ? (
        <>
          <RiShieldCheckLine
            className="size-3.5 text-foreground-icon-tertiary"
            aria-hidden
          />
          <span>{t('pow.ready')}</span>
        </>
      ) : (
        <>
          <RiErrorWarningLine className="size-3.5" aria-hidden />
          <span>{t('pow.failed')}</span>
          <button
            type="button"
            onClick={onRetry}
            className="pointer-events-auto rounded-sm underline underline-offset-2 outline-none hover:text-text-primary focus-visible:ring-2 focus-visible:ring-border-focus-ring"
          >
            {t('common:actions.retry')}
          </button>
        </>
      )}
    </div>
  )
}

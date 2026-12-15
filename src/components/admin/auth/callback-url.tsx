import { useTranslation } from 'react-i18next'

import { CopyButton } from '#/components/application/ui/copy-button'

import { callbackPath } from './constants'

export function CallbackUrl({
  providerId,
  baseUrl,
  label,
}: {
  providerId: string
  baseUrl: string
  label?: string
}) {
  const { t } = useTranslation('admin')
  const url = `${baseUrl}${callbackPath(providerId)}`
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-background-secondary-default px-3 py-2">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-caption-1-regular text-text-tertiary">
          {label ?? t('authAdmin.callbackLabel')}
        </span>
        <code
          dir="ltr"
          className="break-all font-mono text-caption-1-medium text-text-secondary"
        >
          {url}
        </code>
      </div>
      <CopyButton
        text={url}
        size="xs"
        successMessage={t('authAdmin.callbackCopied')}
      />
    </div>
  )
}


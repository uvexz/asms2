import { CopyButton } from '#/components/application/ui/copy-button'

import { callbackPath } from './constants'

export function CallbackUrl({
  providerId,
  baseUrl,
  label = '回调地址',
}: {
  providerId: string
  baseUrl: string
  label?: string
}) {
  const url = `${baseUrl}${callbackPath(providerId)}`
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-background-secondary-default px-3 py-2">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-caption-1-regular text-text-tertiary">
          {label}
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
        successMessage="回调地址已复制"
      />
    </div>
  )
}


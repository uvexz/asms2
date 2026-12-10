import { RiAttachment2 } from '@remixicon/react'

import { formatBytes } from '#/lib/api'
import { cx } from '#/utils/cx'

export interface ReaderAttachment {
  id: string
  filename: string
  size: number
}

export function AttachmentList({
  files,
  direction,
  downloadEnabled,
}: {
  files: ReaderAttachment[]
  direction: 'inbound' | 'outbound'
  downloadEnabled: boolean
}) {
  if (files.length === 0) return null

  return (
    <div className="flex flex-wrap gap-2">
      {files.map((file) => {
        const inner = (
          <>
            <RiAttachment2 className="size-4" aria-hidden />
            {file.filename}
            <span className="text-text-tertiary">{formatBytes(file.size)}</span>
          </>
        )
        const cls =
          'inline-flex items-center gap-2 rounded-lg border border-border-button-default px-3 py-2 text-caption-1-regular text-text-secondary'
        const canDownload = downloadEnabled && direction === 'inbound'
        return canDownload ? (
          <a
            key={file.id}
            href={`/api/attachments/${encodeURIComponent(file.id)}`}
            rel="noreferrer"
            title="下载附件"
            className={cx(cls, 'hover:bg-background-tertiary-default')}
          >
            {inner}
          </a>
        ) : (
          <span
            key={file.id}
            title={
              direction === 'outbound'
                ? '发件时只保存附件名与大小，不保留附件内容'
                : '管理员未开启附件下载，仅展示附件名与大小'
            }
            className={cls}
          >
            {inner}
          </span>
        )
      })}
    </div>
  )
}

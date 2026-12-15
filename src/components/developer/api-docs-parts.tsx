import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Chip } from '#/components/base/badges/chip'
import type { ChipColor } from '#/components/base/badges/chip'
import type { TranslationKey } from '#/i18n/types'

export interface Field {
  name: string
  type: string
  required?: boolean
  description: string
}

export function FieldTable({ fields }: { fields: Field[] }) {
  const { t } = useTranslation('developer')
  return (
    <div className="overflow-x-auto rounded-xl border border-border-table">
      <table className="min-w-full text-start">
        <thead className="bg-background-secondary-default">
          <tr className="border-b border-separator-border">
            <th
              scope="col"
              className="px-3 py-2 text-start text-caption-1-semibold text-text-secondary"
            >
              {t('docs.field')}
            </th>
            <th
              scope="col"
              className="px-3 py-2 text-start text-caption-1-semibold text-text-secondary"
            >
              {t('docs.type')}
            </th>
            <th
              scope="col"
              className="px-3 py-2 text-start text-caption-1-semibold text-text-secondary"
            >
              {t('docs.colDescription')}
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
  descriptionKey: TranslationKey<'developer'>
}[] = [
  {
    code: 'unauthorized',
    status: '401',
    descriptionKey: 'docs.errUnauthorized',
  },
  {
    code: 'forbidden',
    status: '403',
    descriptionKey: 'docs.errForbidden',
  },
  {
    code: 'validation_failed',
    status: '400',
    descriptionKey: 'docs.errValidation',
  },
  {
    code: 'not_found',
    status: '404',
    descriptionKey: 'docs.errNotFound',
  },
  {
    code: 'address_taken',
    status: '409',
    descriptionKey: 'docs.errAddressTaken',
  },
  {
    code: 'mailbox_limit_reached',
    status: '409',
    descriptionKey: 'docs.errMailboxLimit',
  },
  { code: 'quota_exceeded', status: '429', descriptionKey: 'docs.errQuota' },
  {
    code: 'rate_limited',
    status: '429',
    descriptionKey: 'docs.errRateLimited',
  },
  {
    code: 'provider_error',
    status: '502',
    descriptionKey: 'docs.errProviderError',
  },
  {
    code: 'provider_retryable',
    status: '503',
    descriptionKey: 'docs.errProviderRetryable',
  },
  {
    code: 'send_uncertain',
    status: '503',
    descriptionKey: 'docs.errSendUncertain',
  },
  { code: 'conflict', status: '409', descriptionKey: 'docs.errConflict' },
  {
    code: 'not_implemented',
    status: '501',
    descriptionKey: 'docs.errNotImplemented',
  },
  { code: 'internal', status: '500', descriptionKey: 'docs.errInternal' },
]

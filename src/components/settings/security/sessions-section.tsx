import { useEffect, useState } from 'react'
import { RiRefreshLine } from '@remixicon/react'
import { useTranslation } from 'react-i18next'

import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import { PageSection } from '#/components/application/ui/page-section'
import { ErrorState } from '#/components/application/errors/error-state'
import { formatDateTime, unwrap } from '#/lib/api'
import {
  listSessionsFn,
  revokeOtherSessionsFn,
  revokeSessionFn,
} from '#/server/fns/account'

/* ------------------------------------------------------------- sessions ui */

import type { SessionView } from '#/server/fns/account'
import type { Translate } from '#/i18n/types'

/** 把 UA 压成人能读的设备名；识别不出就截断原文，避免长串撑爆列表 */
function describeDevice(
  userAgent: string | null | undefined,
  t: Translate<'settings'>,
): string {
  const ua = userAgent?.trim()
  if (!ua) return t('security.unknownDevice')
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\//.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : t('security.browser')
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Mac OS X/.test(ua)
      ? 'macOS'
      : /Android/.test(ua)
        ? 'Android'
        : /iPhone|iPad/.test(ua)
          ? 'iOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : ''
  return os ? `${browser} · ${os}` : browser
}

export function SessionsSection() {
  const { t, i18n } = useTranslation('settings')
  const [rows, setRows] = useState<SessionView[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<unknown>(null)
  const [revoking, setRevoking] = useState<string | null>(null)
  const [revokingOthers, setRevokingOthers] = useState(false)
  const [currentId, setCurrentId] = useState<string | null>(null)

  async function load() {
    setLoading(true)
    setLoadError(null)
    try {
      const result = unwrap(await listSessionsFn())
      setRows(result.rows)
      setCurrentId(result.currentSessionId)
    } catch (error) {
      setLoadError(error)
      toast.error(t('security.sessionsLoadFailed'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  async function revoke(id: string) {
    if (revoking) return
    setRevoking(id)
    try {
      unwrap(await revokeSessionFn({ data: { id } }))
      toast.success(t('security.sessionRevoked'))
      await load()
    } catch {
      toast.error(t('security.revokeFailed'))
    } finally {
      setRevoking(null)
    }
  }

  async function revokeOthers() {
    if (revokingOthers) return
    setRevokingOthers(true)
    try {
      unwrap(await revokeOtherSessionsFn())
      toast.success(t('security.othersRevoked'))
      await load()
    } catch {
      toast.error(t('security.operationFailed'))
    } finally {
      setRevokingOthers(false)
    }
  }

  return (
    <PageSection
      title={t('security.devices')}
      description={t('security.devicesDesc')}
      actions={
        <Button
          size="small"
          variant="secondary"
          leadingIcon={RiRefreshLine}
          onClick={() => void revokeOthers()}
          disabled={revokingOthers || rows.length <= 1}
        >
          {revokingOthers
            ? t('security.processing')
            : t('security.revokeOthersAction')}
        </Button>
      }
    >
      {loading ? (
        <div className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
          <Spinner className="size-4" /> {t('security.loading')}
        </div>
      ) : loadError ? (
        <ErrorState
          compact
          error={loadError}
          title={t('security.sessionsLoadFailed')}
          onRetry={() => void load()}
        />
      ) : rows.length === 0 ? (
        <p className="text-caption-1-regular text-text-tertiary">
          {t('security.noSessions')}
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {rows.map((row) => (
            <div
              key={row.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-button-default px-3 py-2"
            >
              <div className="flex min-w-0 flex-col">
                <span className="flex items-center gap-2 truncate text-body-medium text-text-primary">
                  {describeDevice(row.userAgent, t)}
                  {row.id === currentId ? (
                    <Chip color="blue">{t('security.currentDevice')}</Chip>
                  ) : null}
                </span>
                <span className="text-caption-1-regular text-text-tertiary">
                  {row.ipAddress ? `${row.ipAddress} · ` : ''}
                  {t('security.signedInOn', {
                    time: formatDateTime(row.createdAt, i18n.language),
                  })}
                </span>
              </div>
              <Button
                size="small"
                variant="ghost"
                onClick={() => void revoke(row.id)}
                disabled={revoking === row.id || row.id === currentId}
              >
                {revoking === row.id
                  ? t('security.processing')
                  : t('security.revoke')}
              </Button>
            </div>
          ))}
        </div>
      )}
    </PageSection>
  )
}

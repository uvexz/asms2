import { useEffect, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { RiPlugLine, RiSaveLine } from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Input } from '#/components/base/input/input'
import { Switch } from '#/components/base/switch/switch'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import { ErrorState } from '#/components/application/errors/error-state'
import { PageSection } from '#/components/admin/ui'
import { unwrap } from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'
import {
  adminGetStorageFn,
  adminSaveStorageFn,
  adminTestStorageFn,
} from '#/server/fns/storage'
import { pageHead } from '#/lib/page-title'

export const Route = createFileRoute('/admin/storage')({
  head: pageHead('admin:storage.pageTitle'),
  component: AdminStorage,
})

type View = Awaited<ReturnType<typeof loadStorage>>
async function loadStorage() {
  return unwrap(await adminGetStorageFn())
}

function AdminStorage() {
  const { t } = useTranslation('admin')
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: queryKeys.admin.storage,
    queryFn: loadStorage,
  })
  const [form, setForm] = useState<View | null>(null)
  const [secret, setSecret] = useState('')
  const [busy, setBusy] = useState<'save' | 'test' | null>(null)

  useEffect(() => {
    if (query.data) setForm(query.data)
  }, [query.data])

  if (query.isError)
    return (
      <ErrorState
        error={query.error}
        title={t('storage.loadFailed')}
        onRetry={() => void query.refetch()}
      />
    )
  if (!form) return <Spinner />

  const set = <TKey extends keyof View>(key: TKey, value: View[TKey]) =>
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev))

  async function save() {
    if (!form) return
    setBusy('save')
    try {
      const next = unwrap(
        await adminSaveStorageFn({
          data: {
            enabled: form.enabled,
            endpoint: form.endpoint,
            region: form.region,
            bucket: form.bucket,
            accessKeyId: form.accessKeyId,
            secretAccessKey: secret || undefined,
            forcePathStyle: form.forcePathStyle,
            keyPrefix: form.keyPrefix,
            maxAttachmentMb: form.maxAttachmentMb,
          },
        }),
      )
      queryClient.setQueryData(queryKeys.admin.storage, next)
      setSecret('')
      toast.success(
        next.enabled ? t('storage.savedEnabled') : t('storage.saved'),
      )
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t('storage.saveFailed'),
      )
    } finally {
      setBusy(null)
    }
  }

  async function test() {
    setBusy('test')
    try {
      const r = unwrap(await adminTestStorageFn())
      toast.success(t('storage.testOk', { ms: r.latencyMs }))
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : t('storage.testFailed'),
      )
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageSection
        title={t('storage.downloadTitle')}
        description={t('storage.downloadDesc')}
      >
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-body-medium text-text-primary">
              {t('storage.enableDownload')}
            </p>
            <p className="text-caption-1-regular text-text-tertiary">
              {t('storage.enableDesc')}
            </p>
          </div>
          <Switch
            aria-label={t('storage.enableDownload')}
            isSelected={form.enabled}
            onChange={(v) => set('enabled', v)}
          />
        </div>
      </PageSection>

      <PageSection
        title={t('storage.s3Title')}
        description={t('storage.s3Desc')}
      >
        <div className="grid gap-4 md:grid-cols-2">
          <Input
            label="Endpoint"
            value={form.endpoint}
            onChange={(v) => set('endpoint', v)}
            placeholder="https://<account>.r2.cloudflarestorage.com"
            inputDir="ltr"
          />
          <Input
            label="Region"
            value={form.region}
            onChange={(v) => set('region', v)}
            placeholder="auto / us-east-1"
            inputDir="ltr"
          />
          <Input
            label="Bucket"
            value={form.bucket}
            onChange={(v) => set('bucket', v)}
            inputDir="ltr"
          />
          <Input
            label={t('storage.keyPrefix')}
            value={form.keyPrefix}
            onChange={(v) => set('keyPrefix', v)}
            inputDir="ltr"
          />
          <Input
            label="Access Key ID"
            value={form.accessKeyId}
            onChange={(v) => set('accessKeyId', v)}
            inputDir="ltr"
          />
          <Input
            label="Secret Access Key"
            type="password"
            value={secret}
            onChange={setSecret}
            placeholder={
              form.secretLast4
                ? t('storage.secretSaved', { last4: form.secretLast4 })
                : ''
            }
            inputDir="ltr"
          />
          <Input
            label={t('storage.maxAttachmentMb')}
            type="number"
            value={String(form.maxAttachmentMb)}
            onChange={(v) => set('maxAttachmentMb', Number(v) || 1)}
            inputDir="ltr"
          />
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-body-medium text-text-primary">
                {t('storage.pathStyle')}
              </p>
              <p className="text-caption-1-regular text-text-tertiary">
                {t('storage.pathStyleDesc')}
              </p>
            </div>
            <Switch
              aria-label={t('storage.pathStyleAria')}
              isSelected={form.forcePathStyle}
              onChange={(v) => set('forcePathStyle', v)}
            />
          </div>
        </div>
        <div className="mt-4 flex gap-2">
          <Button
            leadingIcon={RiSaveLine}
            disabled={busy !== null}
            onClick={() => void save()}
          >
            {busy === 'save' ? t('storage.saving') : t('storage.save')}
          </Button>
          <Button
            leadingIcon={RiPlugLine}
            disabled={busy !== null || !query.data?.secretLast4}
            onClick={() => void test()}
          >
            {busy === 'test' ? t('storage.testing') : t('storage.test')}
          </Button>
        </div>
      </PageSection>
    </div>
  )
}

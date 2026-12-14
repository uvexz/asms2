import { useEffect, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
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
  head: pageHead('附件存储 · 管理后台'),
  component: AdminStorage,
})

type View = Awaited<ReturnType<typeof loadStorage>>
async function loadStorage() {
  return unwrap(await adminGetStorageFn())
}

function AdminStorage() {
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
        title="存储配置加载失败"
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
      toast.success(next.enabled ? '已保存，附件下载已开启' : '已保存')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败')
    } finally {
      setBusy(null)
    }
  }

  async function test() {
    setBusy('test')
    try {
      const r = unwrap(await adminTestStorageFn())
      toast.success(`连接正常，读写耗时 ${r.latencyMs} ms`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '测试失败')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageSection
        title="附件下载"
        description="附件首次下载时从服务商拉取并转存到 S3 兼容存储，之后通过 5 分钟有效的签名链接下载。未开启时用户只能看到附件名。"
      >
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-body-medium text-text-primary">开启附件下载</p>
            <p className="text-caption-1-regular text-text-tertiary">
              保存时会先做一次写入、读取、删除测试，失败则不会开启
            </p>
          </div>
          <Switch
            aria-label="开启附件下载"
            isSelected={form.enabled}
            onChange={(v) => set('enabled', v)}
          />
        </div>
      </PageSection>

      <PageSection
        title="S3 配置"
        description="支持 AWS S3、Cloudflare R2、MinIO、阿里云 OSS 等 S3 兼容服务"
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
            label="对象键前缀"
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
                ? `已保存（末四位 ${form.secretLast4}），留空不修改`
                : ''
            }
            inputDir="ltr"
          />
          <Input
            label="单个附件上限（MB）"
            type="number"
            value={String(form.maxAttachmentMb)}
            onChange={(v) => set('maxAttachmentMb', Number(v) || 1)}
            inputDir="ltr"
          />
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-body-medium text-text-primary">
                Path-style 访问
              </p>
              <p className="text-caption-1-regular text-text-tertiary">
                R2、MinIO 选开；AWS 虚拟主机风格选关
              </p>
            </div>
            <Switch
              aria-label="使用路径风格访问"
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
            {busy === 'save' ? '保存中…' : '保存'}
          </Button>
          <Button
            leadingIcon={RiPlugLine}
            disabled={busy !== null || !query.data?.secretLast4}
            onClick={() => void test()}
          >
            {busy === 'test' ? '测试中…' : '测试连接'}
          </Button>
        </div>
      </PageSection>
    </div>
  )
}

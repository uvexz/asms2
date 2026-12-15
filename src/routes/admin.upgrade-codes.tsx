import { useMemo, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  RiAddLine,
  RiDeleteBinLine,
  RiFileCopyLine,
  RiKey2Line,
} from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import { Input } from '#/components/base/input/input'
import {
  AlertDialog,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from '#/components/base/modal/modal'
import { Select, SelectItem } from '#/components/base/select/select'
import { Switch } from '#/components/base/switch/switch'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import { ErrorState } from '#/components/application/errors/error-state'
import { EmptyHint, PageSection } from '#/components/admin/ui'
import {
  adminCreateUpgradeCodeFn,
  adminDeleteUpgradeCodeFn,
  adminListLevelsFn,
  adminListUpgradeCodesFn,
  adminUpdateUpgradeCodeFn,
} from '#/server/fns/admin'
import { formatDateTime, unwrap } from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'
import { pageHead } from '#/lib/page-title'
import { localizeError } from '#/i18n/errors'

export const Route = createFileRoute('/admin/upgrade-codes')({
  head: pageHead('admin:upgradeCodes.pageTitle'),
  component: AdminUpgradeCodes,
})

interface CodeRow {
  id: string
  code: string
  levelId: string
  levelName: string
  note: string | null
  maxUses: number | null
  usedCount: number
  startsAt: number | null
  endsAt: number | null
  enabled: boolean
  createdAt: number
}

interface CodeForm {
  levelId: string
  note: string
  maxUses: string
  startsAt: string
  endsAt: string
  code: string
}

function emptyForm(): CodeForm {
  return {
    levelId: '',
    note: '',
    maxUses: '',
    startsAt: '',
    endsAt: '',
    code: '',
  }
}

/** 展示用分段：ABCD-EFGH-IJKL-MNOP */
function formatCode(code: string): string {
  return code.replace(/(.{4})(?=.)/g, '$1-')
}

/** `<input type="datetime-local">` 的本地时间字符串 → 毫秒时间戳；空串返回 null */
function toTimestamp(value: string): number | null {
  if (!value.trim()) return null
  const parsed = new Date(value).getTime()
  return Number.isFinite(parsed) ? parsed : null
}

function AdminUpgradeCodes() {
  const { t, i18n } = useTranslation('admin')
  const queryClient = useQueryClient()
  const [creating, setCreating] = useState(false)
  const [deleting, setDeleting] = useState<CodeRow | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const codes = useQuery({
    queryKey: queryKeys.admin.upgradeCodes,
    queryFn: async () => unwrap(await adminListUpgradeCodesFn()),
  })

  const levels = useQuery({
    queryKey: queryKeys.admin.levels,
    queryFn: async () => unwrap(await adminListLevelsFn()),
  })

  const levelOptions = useMemo(
    () => (levels.data ?? []).map((row) => ({ id: row.id, name: row.name })),
    [levels.data],
  )

  async function refresh() {
    await queryClient.invalidateQueries({
      queryKey: queryKeys.admin.upgradeCodes,
    })
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(t('upgradeCodes.copied'))
    } catch {
      toast.error(t('upgradeCodes.copyFailed'))
    }
  }

  async function toggleEnabled(row: CodeRow, enabled: boolean) {
    setBusy(row.id)
    try {
      const result = await adminUpdateUpgradeCodeFn({
        data: { id: row.id, enabled },
      })
      if (!result.ok) {
        toast.error(localizeError(t, result.error))
        return
      }
      await refresh()
    } catch {
      toast.error(t('upgradeCodes.opFailed'))
    } finally {
      setBusy(null)
    }
  }

  async function remove(row: CodeRow) {
    const result = await adminDeleteUpgradeCodeFn({ data: { id: row.id } })
    if (!result.ok) {
      toast.error(localizeError(t, result.error))
      throw new Error(localizeError(t, result.error))
    }
    toast.success(t('upgradeCodes.deleted'))
    setDeleting(null)
    await refresh()
  }

  const rows = codes.data ?? []

  return (
    <div className="flex flex-col gap-5">
      <PageSection
        title={t('upgradeCodes.title')}
        description={t('upgradeCodes.description')}
        actions={
          <Button leadingIcon={RiAddLine} onClick={() => setCreating(true)}>
            {t('upgradeCodes.newCode')}
          </Button>
        }
      >
        {codes.isLoading ? (
          <div className="flex justify-center py-10">
            <Spinner className="size-5" />
          </div>
        ) : null}

        {codes.isError ? (
          <ErrorState
            error={codes.error}
            title={t('upgradeCodes.loadFailed')}
            onRetry={() => void codes.refetch()}
          />
        ) : null}

        {!codes.isLoading && !codes.isError && rows.length === 0 ? (
          <EmptyHint>{t('upgradeCodes.empty')}</EmptyHint>
        ) : null}

        <div className="flex flex-col gap-3">
          {rows.map((row) => (
            <div
              key={row.id}
              className="rounded-2xl border border-border-button-default p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <code
                    className="font-mono text-body-medium tracking-wider text-text-primary"
                    dir="ltr"
                  >
                    {formatCode(row.code)}
                  </code>
                  <Chip color="purple">{row.levelName}</Chip>
                  <Chip color={row.enabled ? 'lime' : 'gray'}>
                    {row.enabled
                      ? t('upgradeCodes.enabledOn')
                      : t('upgradeCodes.disabled')}
                  </Chip>
                  <Chip color="neutral">
                    {t('upgradeCodes.used', {
                      used: row.usedCount,
                      max:
                        row.maxUses === null
                          ? t('upgradeCodes.unlimited')
                          : row.maxUses,
                    })}
                  </Chip>
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    size="small"
                    variant="secondary"
                    leadingIcon={RiFileCopyLine}
                    onClick={() => void copy(formatCode(row.code))}
                  >
                    {t('upgradeCodes.copy')}
                  </Button>
                  <Switch
                    size="sm"
                    isSelected={row.enabled}
                    onChange={(value) => void toggleEnabled(row, value)}
                    aria-label={t('upgradeCodes.enableAria', {
                      code: formatCode(row.code),
                    })}
                  >
                    {t('upgradeCodes.enable')}
                  </Switch>
                  <Button
                    size="small"
                    variant="ghost"
                    aria-label={t('upgradeCodes.deleteAria', {
                      code: formatCode(row.code),
                    })}
                    onClick={() => setDeleting(row)}
                    disabled={busy === row.id}
                  >
                    <RiDeleteBinLine className="size-4" aria-hidden />
                  </Button>
                </div>
              </div>

              <div className="mt-3 grid gap-2 text-caption-1-regular text-text-secondary sm:grid-cols-2">
                <span>
                  {row.startsAt
                    ? t('upgradeCodes.activeAt', {
                        time: formatDateTime(row.startsAt, i18n.language),
                      })
                    : t('upgradeCodes.activeNow')}
                </span>
                <span>
                  {row.endsAt
                    ? t('upgradeCodes.expiresAt', {
                        time: formatDateTime(row.endsAt, i18n.language),
                      })
                    : t('upgradeCodes.longTerm')}
                </span>
                {row.note ? (
                  <span className="sm:col-span-2">
                    {t('upgradeCodes.note', { note: row.note })}
                  </span>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      </PageSection>

      {creating ? (
        <CodeEditor
          levelOptions={levelOptions}
          onClose={() => setCreating(false)}
          onSaved={async () => {
            setCreating(false)
            await refresh()
          }}
        />
      ) : null}

      <AlertDialog
        isOpen={Boolean(deleting)}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        title={t('upgradeCodes.deleteTitle')}
        description={
          deleting
            ? t('upgradeCodes.deleteConfirm', {
                code: formatCode(deleting.code),
                count: deleting.usedCount,
              })
            : ''
        }
        confirmLabel={t('upgradeCodes.delete')}
        cancelLabel={t('upgradeCodes.cancel')}
        pendingLabel={t('upgradeCodes.deleting')}
        onConfirm={async () => {
          if (deleting) await remove(deleting)
        }}
      />
    </div>
  )
}

function CodeEditor({
  levelOptions,
  onClose,
  onSaved,
}: {
  levelOptions: { id: string; name: string }[]
  onClose: () => void
  onSaved: () => void
}) {
  const { t } = useTranslation('admin')
  const [form, setForm] = useState<CodeForm>(emptyForm())
  const [saving, setSaving] = useState(false)

  function patch(next: Partial<CodeForm>) {
    setForm((prev) => ({ ...prev, ...next }))
  }

  async function save() {
    if (saving) return
    if (!form.levelId) {
      toast.error(t('upgradeCodes.errLevel'))
      return
    }

    const maxUsesRaw = form.maxUses.trim()
    const maxUses = maxUsesRaw === '' ? null : Number(maxUsesRaw)
    if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1)) {
      toast.error(t('upgradeCodes.errMaxUses'))
      return
    }

    const startsAt = toTimestamp(form.startsAt)
    const endsAt = toTimestamp(form.endsAt)
    if (startsAt !== null && endsAt !== null && endsAt <= startsAt) {
      toast.error(t('upgradeCodes.errEnds'))
      return
    }

    setSaving(true)
    try {
      const result = await adminCreateUpgradeCodeFn({
        data: {
          levelId: form.levelId,
          note: form.note.trim() || null,
          maxUses,
          startsAt,
          endsAt,
          code: form.code.trim() || null,
        },
      })
      if (!result.ok) {
        toast.error(localizeError(t, result.error))
        return
      }
      toast.success(
        t('upgradeCodes.created', { code: formatCode(result.data.code) }),
      )
      onSaved()
    } catch {
      toast.error(t('upgradeCodes.createFailed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      isOpen
      onOpenChange={(open) => (!open ? onClose() : undefined)}
      size="lg"
    >
      {(renderProps) => (
        <>
          <ModalHeader
            title={t('upgradeCodes.newTitle')}
            description={t('upgradeCodes.newDesc')}
            icon={RiKey2Line}
          />
          <ModalBody className="flex flex-col gap-4">
            <Select
              label={t('upgradeCodes.level')}
              placeholder={t('upgradeCodes.selectLevel')}
              selectedKey={form.levelId || null}
              onSelectionChange={(key) => patch({ levelId: String(key) })}
            >
              {levelOptions.map((option) => (
                <SelectItem key={option.id} id={option.id}>
                  {option.name}
                </SelectItem>
              ))}
            </Select>

            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label={t('upgradeCodes.maxUses')}
                type="number"
                value={form.maxUses}
                onChange={(value) => patch({ maxUses: value })}
              />
              <Input
                label={t('upgradeCodes.customCode')}
                value={form.code}
                onChange={(value) => patch({ code: value })}
                placeholder={t('upgradeCodes.codePlaceholder')}
                autoCorrect="off"
                spellCheck="false"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label={t('upgradeCodes.startsAt')}
                type="datetime-local"
                value={form.startsAt}
                onChange={(value) => patch({ startsAt: value })}
              />
              <Input
                label={t('upgradeCodes.endsAt')}
                type="datetime-local"
                value={form.endsAt}
                onChange={(value) => patch({ endsAt: value })}
              />
            </div>

            <Input
              label={t('upgradeCodes.noteLabel')}
              value={form.note}
              onChange={(value) => patch({ note: value })}
              placeholder={t('upgradeCodes.notePlaceholder')}
            />
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={renderProps.close}>
              {t('upgradeCodes.cancel')}
            </Button>
            <Button onClick={save} disabled={saving}>
              {saving ? t('upgradeCodes.creating') : t('upgradeCodes.create')}
            </Button>
          </ModalFooter>
        </>
      )}
    </Modal>
  )
}

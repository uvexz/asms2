import { useMemo, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { RiAddLine } from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { AlertDialog } from '#/components/base/modal/modal'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import { ErrorState } from '#/components/application/errors/error-state'
import { EmptyHint, PageSection } from '#/components/admin/ui'
import {
  adminDeleteLevelFn,
  adminListDomainsFn,
  adminListLevelsFn,
  adminSetDefaultLevelFn,
} from '#/server/fns/admin'
import { unwrap } from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'

import { LevelCard } from '#/components/admin/levels/level-card'
import { LevelEditor } from '#/components/admin/levels/level-editor'
import { emptyForm, rowToForm } from '#/components/admin/levels/level-form'
import type { LevelForm, LevelRow } from '#/components/admin/levels/level-form'
import { pageHead } from '#/lib/page-title'
import { localizeError } from '#/i18n/errors'

export const Route = createFileRoute('/admin/levels')({
  head: pageHead('admin:levelsAdmin.pageTitle'),
  component: AdminLevels,
})

function AdminLevels() {
  const { t } = useTranslation('admin')
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState<LevelForm | null>(null)
  const [deleting, setDeleting] = useState<LevelRow | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const levels = useQuery({
    queryKey: queryKeys.admin.levels,
    queryFn: async () => unwrap(await adminListLevelsFn()),
  })

  const domains = useQuery({
    queryKey: queryKeys.admin.domains,
    queryFn: async () => unwrap(await adminListDomainsFn()),
  })

  const domainOptions = useMemo(
    () => (domains.data ?? []).map((d) => ({ id: d.id, hostname: d.hostname })),
    [domains.data],
  )

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: queryKeys.admin.levels })
  }

  async function setDefault(row: LevelRow) {
    setBusy(row.id)
    try {
      const result = await adminSetDefaultLevelFn({ data: { id: row.id } })
      if (!result.ok) {
        toast.error(localizeError(t, result.error))
        return
      }
      toast.success(t('levelsAdmin.defaultSet', { name: row.name }))
      await refresh()
    } catch {
      toast.error(t('levelsAdmin.opFailed'))
    } finally {
      setBusy(null)
    }
  }

  async function remove(row: LevelRow) {
    const result = await adminDeleteLevelFn({ data: { id: row.id } })
    if (!result.ok) {
      toast.error(localizeError(t, result.error))
      throw new Error(localizeError(t, result.error))
    }
    toast.success(t('levelsAdmin.deleted'))
    setDeleting(null)
    await refresh()
  }

  const rows = levels.data ?? []

  return (
    <div className="flex flex-col gap-5">
      <PageSection
        title={t('levelsAdmin.title')}
        description={t('levelsAdmin.description')}
        actions={
          <Button
            leadingIcon={RiAddLine}
            onClick={() => setEditing(emptyForm())}
          >
            {t('levelsAdmin.newLevel')}
          </Button>
        }
      >
        {levels.isLoading ? (
          <div className="flex justify-center py-10">
            <Spinner className="size-5" />
          </div>
        ) : null}

        {levels.isError ? (
          <ErrorState
            error={levels.error}
            title={t('levelsAdmin.loadFailed')}
            onRetry={() => void levels.refetch()}
          />
        ) : null}

        {!levels.isLoading && !levels.isError && rows.length === 0 ? (
          <EmptyHint>{t('levelsAdmin.empty')}</EmptyHint>
        ) : null}

        <div className="flex flex-col gap-3">
          {rows.map((row) => (
            <LevelCard
              key={row.id}
              row={row}
              busy={busy === row.id}
              onEdit={() => setEditing(rowToForm(row))}
              onDelete={() => setDeleting(row)}
              onSetDefault={() => void setDefault(row)}
            />
          ))}
        </div>
      </PageSection>

      {editing ? (
        <LevelEditor
          form={editing}
          domainOptions={domainOptions}
          levelOptions={rows.map((row) => ({
            id: row.id,
            name: row.name,
            sortOrder: row.sortOrder,
          }))}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null)
            await refresh()
          }}
        />
      ) : null}

      <AlertDialog
        isOpen={Boolean(deleting)}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        title={t('levelsAdmin.deleteTitle')}
        description={
          deleting
            ? t('levelsAdmin.deleteConfirm', {
                name: deleting.name,
                count: deleting.userCount,
              })
            : ''
        }
        confirmLabel={t('levelsAdmin.delete')}
        cancelLabel={t('levelsAdmin.cancel')}
        pendingLabel={t('levelsAdmin.deleting')}
        onConfirm={async () => {
          if (deleting) await remove(deleting)
        }}
      />
    </div>
  )
}

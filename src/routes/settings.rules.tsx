import { useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { RiAddLine, RiForbidLine, RiRefreshLine } from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import { Input } from '#/components/base/input/input'
import { AlertDialog } from '#/components/base/modal/modal'
import { Select, SelectItem } from '#/components/base/select/select'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import { ErrorState } from '#/components/application/errors/error-state'
import {
  EmptyHint,
  PageSection,
} from '#/components/application/ui/page-section'
import { formatDateTime, unwrap } from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'
import {
  addInboundRuleFn,
  listInboundRulesFn,
  removeInboundRuleFn,
} from '#/server/fns/mail'
import type {
  BlockKind,
  InboundRuleAction,
  InboundRuleView,
} from '#/server/mail/blocklist'
import { pageHead } from '#/lib/page-title'
import { localizeError } from '#/i18n/errors'

export const Route = createFileRoute('/settings/rules')({
  head: pageHead('settings:rules.pageTitle'),
  component: InboundRulesPage,
})

const KIND_KEYS: Record<BlockKind, string> = {
  address: 'rules.kindAddress',
  domain: 'rules.kindDomain',
  pattern: 'rules.kindPattern',
}

const ACTION_KEYS: Record<InboundRuleAction, string> = {
  archive: 'rules.actionArchive',
  star: 'rules.actionStar',
  mark_read: 'rules.actionMarkRead',
  trash: 'rules.actionTrash',
}

function formatMatch(kind: BlockKind, value: string) {
  return kind === 'domain' ? `@${value}` : value
}

function InboundRulesPage() {
  const { t } = useTranslation('settings')
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-title-2-medium text-text-primary">
          {t('rules.heading')}
        </h2>
        <p className="mt-1 text-body-regular text-text-secondary">
          {t('rules.description')}
        </p>
      </div>

      <InboundRulesSection />
    </div>
  )
}

function InboundRulesSection() {
  const { t, i18n } = useTranslation('settings')
  const queryClient = useQueryClient()
  const [match, setMatch] = useState('')
  const [subject, setSubject] = useState('')
  const [action, setAction] = useState<InboundRuleAction>('archive')
  const [removing, setRemoving] = useState<InboundRuleView | null>(null)

  const query = useQuery({
    queryKey: queryKeys.inboundRules,
    queryFn: async () => unwrap(await listInboundRulesFn()),
    staleTime: 10_000,
  })

  const addMutation = useMutation({
    mutationFn: async (input: {
      match: string
      subjectContains?: string
      action: InboundRuleAction
    }) => unwrap(await addInboundRuleFn({ data: input })),
    onSuccess: () => {
      setMatch('')
      setSubject('')
      toast.success(t('rules.addSuccess'))
      void queryClient.invalidateQueries({ queryKey: queryKeys.inboundRules })
    },
    onError: (error: Error) => toast.error(localizeError(t, error)),
  })

  const removeMutation = useMutation({
    mutationFn: async (id: string) =>
      unwrap(await removeInboundRuleFn({ data: { id } })),
  })

  function submit() {
    const trimmed = match.trim()
    if (!trimmed) {
      toast.error(t('rules.pleaseEnter'))
      return
    }
    addMutation.mutate({
      match: trimmed,
      subjectContains: subject.trim() || undefined,
      action,
    })
  }

  async function remove(rule: InboundRuleView) {
    try {
      await removeMutation.mutateAsync(rule.id)
    } catch (error) {
      toast.error(localizeError(t, error))
      throw error
    }
    toast.success(t('rules.removeSuccess'))
    setRemoving(null)
    void queryClient.invalidateQueries({ queryKey: queryKeys.inboundRules })
  }

  const rules = query.data ?? []

  return (
    <>
      <PageSection
        title={t('rules.title')}
        description={t('rules.sectionDescription')}
        actions={
          <Button
            size="small"
            variant="secondary"
            leadingIcon={RiRefreshLine}
            onClick={() => void query.refetch()}
          >
            {t('rules.refresh')}
          </Button>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-end gap-3">
              <Input
                label={t('rules.sender')}
                placeholder={t('rules.senderPlaceholder')}
                value={match}
                onChange={setMatch}
                className="min-w-0 flex-1 basis-56 max-w-sm"
                inputDir="ltr"
                autoCorrect="off"
                spellCheck="false"
              />
              <Input
                label={t('rules.subject')}
                placeholder={t('rules.subjectPlaceholder')}
                value={subject}
                onChange={setSubject}
                className="w-40"
              />
              <Select
                label={t('rules.action')}
                selectedKey={action}
                onSelectionChange={(key) => setAction(key as InboundRuleAction)}
                className="w-36"
                triggerClassName="h-9 py-0"
              >
                <SelectItem id="archive">{t('rules.actionArchive')}</SelectItem>
                <SelectItem id="star">{t('rules.actionStar')}</SelectItem>
                <SelectItem id="mark_read">
                  {t('rules.actionMarkRead')}
                </SelectItem>
                <SelectItem id="trash">{t('rules.actionTrash')}</SelectItem>
              </Select>
              <Button
                leadingIcon={RiAddLine}
                onClick={submit}
                disabled={addMutation.isPending}
              >
                {addMutation.isPending ? t('rules.adding') : t('rules.add')}
              </Button>
            </div>
            <p className="text-pretty text-caption-1-regular text-text-tertiary">
              {t('rules.matchHint')}
            </p>
          </div>

          {query.isLoading ? (
            <div className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
              <Spinner className="size-4" /> {t('rules.loading')}
            </div>
          ) : null}

          {query.isError ? (
            <ErrorState
              compact
              title={t('rules.loadFailed')}
              error={query.error}
              onRetry={() => void query.refetch()}
              className="py-4"
            />
          ) : null}

          {query.isSuccess && rules.length === 0 ? (
            <EmptyHint>{t('rules.empty')}</EmptyHint>
          ) : null}

          {rules.length > 0 ? (
            <div className="flex flex-col gap-2">
              {rules.map((rule) => (
                <div
                  key={rule.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-button-default px-3 py-2"
                >
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span
                        className="truncate text-body-medium text-text-primary"
                        dir="ltr"
                      >
                        {formatMatch(rule.matchKind, rule.matchValue)}
                      </span>
                      <Chip color="gray">
                        {t(KIND_KEYS[rule.matchKind] as never)}
                      </Chip>
                      <Chip color="neutral">
                        {t(ACTION_KEYS[rule.action] as never)}
                      </Chip>
                    </div>
                    <span className="text-caption-1-regular text-text-tertiary">
                      {rule.subjectContains
                        ? `${t('rules.subjectContains', {
                            subject: rule.subjectContains,
                          })} · `
                        : ''}
                      {t('rules.createdOn', {
                        time: formatDateTime(rule.createdAt, i18n.language),
                      })}
                    </span>
                  </div>
                  <Button
                    size="small"
                    variant="ghost"
                    aria-label={t('rules.deleteTitle')}
                    onClick={() => setRemoving(rule)}
                  >
                    {t('rules.delete')}
                  </Button>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </PageSection>

      <AlertDialog
        isOpen={Boolean(removing)}
        onOpenChange={(open) => {
          if (!open) setRemoving(null)
        }}
        title={t('rules.deleteTitle')}
        icon={RiForbidLine}
        variant="default"
        description={t('rules.deleteDescription')}
        confirmLabel={t('rules.delete')}
        cancelLabel={t('rules.cancel')}
        pendingLabel={t('rules.deleting')}
        onConfirm={async () => {
          if (removing) await remove(removing)
        }}
      />
    </>
  )
}

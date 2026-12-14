import { useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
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

export const Route = createFileRoute('/settings/rules')({
  head: pageHead('收件规则 · 个人设置'),
  component: InboundRulesPage,
})

const KIND_LABEL: Record<BlockKind, string> = {
  address: '地址',
  domain: '域名',
  pattern: '通配',
}

const ACTION_LABEL: Record<InboundRuleAction, string> = {
  archive: '归档',
  star: '加星标',
  mark_read: '标为已读',
  trash: '移入回收站',
}

const MATCH_HINT =
  '自动识别：完整地址精确匹配；example.com 或 @example.com 匹配该域名及子域名；含 * 为通配（如 noreply-*@*.example.com），不区分大小写'

function formatMatch(kind: BlockKind, value: string) {
  return kind === 'domain' ? `@${value}` : value
}

function InboundRulesPage() {
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-title-2-medium text-text-primary">收件规则</h2>
        <p className="mt-1 text-body-regular text-text-secondary">
          命中发件人条件的新邮件会在入库时自动归档、加星标、标为已读或移入回收站。黑名单与反垃圾已合并到「反垃圾」页面统一管理。
        </p>
      </div>

      <InboundRulesSection />
    </div>
  )
}

function InboundRulesSection() {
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
      toast.success('已添加收件规则，对之后收到的邮件生效')
      void queryClient.invalidateQueries({ queryKey: queryKeys.inboundRules })
    },
    onError: (error: Error) => toast.error(error.message),
  })

  const removeMutation = useMutation({
    mutationFn: async (id: string) =>
      unwrap(await removeInboundRuleFn({ data: { id } })),
  })

  function submit() {
    const trimmed = match.trim()
    if (!trimmed) {
      toast.error('请填写发件人匹配条件')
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
      toast.error(
        error instanceof Error ? error.message : '删除失败，请稍后重试',
      )
      throw error
    }
    toast.success('已删除收件规则')
    setRemoving(null)
    void queryClient.invalidateQueries({ queryKey: queryKeys.inboundRules })
  }

  const rules = query.data ?? []

  return (
    <>
      <PageSection
        title="收件规则"
        description="发件人命中（且主题包含关键字，可选）时，新邮件入库即自动归档、加星标、标为已读或移入回收站；多条命中时叠加生效"
        actions={
          <Button
            size="small"
            variant="secondary"
            leadingIcon={RiRefreshLine}
            onClick={() => void query.refetch()}
          >
            刷新
          </Button>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-end gap-3">
              <Input
                label="发件人"
                placeholder="news@example.com、example.com 或 *@*.example.com"
                value={match}
                onChange={setMatch}
                className="min-w-0 flex-1 basis-56 max-w-sm"
                inputDir="ltr"
                autoCorrect="off"
                spellCheck="false"
              />
              <Input
                label="主题包含（可选）"
                placeholder="如：账单"
                value={subject}
                onChange={setSubject}
                className="w-40"
              />
              <Select
                label="动作"
                selectedKey={action}
                onSelectionChange={(key) => setAction(key as InboundRuleAction)}
                className="w-36"
                triggerClassName="h-9 py-0"
              >
                <SelectItem id="archive">归档</SelectItem>
                <SelectItem id="star">加星标</SelectItem>
                <SelectItem id="mark_read">标为已读</SelectItem>
                <SelectItem id="trash">移入回收站</SelectItem>
              </Select>
              <Button
                leadingIcon={RiAddLine}
                onClick={submit}
                disabled={addMutation.isPending}
              >
                {addMutation.isPending ? '添加中…' : '添加规则'}
              </Button>
            </div>
            <p className="text-pretty text-caption-1-regular text-text-tertiary">
              {MATCH_HINT}
            </p>
          </div>

          {query.isLoading ? (
            <div className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
              <Spinner className="size-4" /> 加载中…
            </div>
          ) : null}

          {query.isError ? (
            <ErrorState
              compact
              title="读取收件规则失败"
              error={query.error}
              onRetry={() => void query.refetch()}
              className="py-4"
            />
          ) : null}

          {query.isSuccess && rules.length === 0 ? (
            <EmptyHint>还没有收件规则。</EmptyHint>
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
                      <Chip color="gray">{KIND_LABEL[rule.matchKind]}</Chip>
                      <Chip color="neutral">{ACTION_LABEL[rule.action]}</Chip>
                    </div>
                    <span className="text-caption-1-regular text-text-tertiary">
                      {rule.subjectContains
                        ? `主题包含「${rule.subjectContains}」 · `
                        : ''}
                      创建于 {formatDateTime(rule.createdAt)}
                    </span>
                  </div>
                  <Button
                    size="small"
                    variant="ghost"
                    aria-label="删除收件规则"
                    onClick={() => setRemoving(rule)}
                  >
                    删除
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
        title="删除收件规则"
        icon={RiForbidLine}
        variant="default"
        description="删除后新邮件不再按该规则处理；已处理过的邮件保持不变。"
        confirmLabel="删除"
        cancelLabel="取消"
        pendingLabel="删除中…"
        onConfirm={async () => {
          if (removing) await remove(removing)
        }}
      />
    </>
  )
}

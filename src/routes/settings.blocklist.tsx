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
  addBlockEntryFn,
  addInboundRuleFn,
  listBlockEntriesFn,
  listInboundRulesFn,
  removeBlockEntryFn,
  removeInboundRuleFn,
} from '#/server/fns/mail'
import type {
  BlockEntryView,
  BlockKind,
  InboundRuleAction,
  InboundRuleView,
} from '#/server/mail/blocklist'
import { pageHead } from '#/lib/page-title'

export const Route = createFileRoute('/settings/blocklist')({
  head: pageHead('规则及黑名单 · 个人设置'),
  component: BlocklistPage,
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

function labelOf(entry: BlockEntryView) {
  return formatMatch(entry.kind, entry.value)
}

function BlocklistPage() {
  const queryClient = useQueryClient()
  const [value, setValue] = useState('')
  const [removing, setRemoving] = useState<BlockEntryView | null>(null)

  const query = useQuery({
    queryKey: queryKeys.blocklist,
    queryFn: async () => unwrap(await listBlockEntriesFn()),
    staleTime: 10_000,
  })

  const addMutation = useMutation({
    mutationFn: async (input: { value: string }) =>
      unwrap(await addBlockEntryFn({ data: input })),
    onSuccess: (result) => {
      setValue('')
      toast.success(
        !result.created
          ? `${labelOf(result.entry)} 已在黑名单中`
          : result.trashedCount > 0
            ? `已拉黑 ${labelOf(result.entry)}，${result.trashedCount} 封邮件移入回收站`
            : `已拉黑 ${labelOf(result.entry)}`,
      )
      void queryClient.invalidateQueries({ queryKey: queryKeys.blocklist })
      void queryClient.invalidateQueries({ queryKey: queryKeys.mailboxes })
      void queryClient.invalidateQueries({ queryKey: queryKeys.messages.all })
    },
    onError: (error: Error) => toast.error(error.message),
  })

  const removeMutation = useMutation({
    mutationFn: async (id: string) =>
      unwrap(await removeBlockEntryFn({ data: { id } })),
  })

  function submit() {
    const trimmed = value.trim()
    if (!trimmed) {
      toast.error('请填写要拉黑的地址、域名或通配规则')
      return
    }
    addMutation.mutate({ value: trimmed })
  }

  async function remove(entry: BlockEntryView) {
    try {
      await removeMutation.mutateAsync(entry.id)
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : '解除失败，请稍后重试',
      )
      throw error
    }
    toast.success(`已解除拉黑 ${labelOf(entry)}`)
    setRemoving(null)
    void queryClient.invalidateQueries({ queryKey: queryKeys.blocklist })
  }

  const entries = query.data ?? []

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-title-2-medium text-text-primary">规则及黑名单</h2>
        <p className="mt-1 text-body-regular text-text-secondary">
          收件规则让命中条件的新邮件自动归档、加星标、标为已读或移入回收站；黑名单则拉黑发件地址、整个发件域名或通配规则。两者都对你账号下的所有邮箱生效。
        </p>
      </div>

      <InboundRulesSection />

      <PageSection
        title="新增黑名单"
        description="拉黑后新邮件直接丢弃，不会进入任何文件夹；拉黑时已有的邮件会移入回收站"
      >
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-end gap-3">
            <Input
              label="地址 / 域名 / 通配"
              placeholder="spammer@example.com、example.com 或 noreply-*@*.example.com"
              value={value}
              onChange={setValue}
              className="min-w-0 flex-1 basis-64 max-w-md"
              inputDir="ltr"
              autoCorrect="off"
              spellCheck="false"
            />
            <Button
              leadingIcon={RiAddLine}
              onClick={submit}
              disabled={addMutation.isPending}
            >
              {addMutation.isPending ? '添加中…' : '添加'}
            </Button>
          </div>
          <p className="text-pretty text-caption-1-regular text-text-tertiary">
            {MATCH_HINT}
          </p>
        </div>
      </PageSection>

      <PageSection
        title="已拉黑"
        description="解除后新邮件恢复接收；已移入回收站的邮件不会自动恢复，需要时请到回收站手动移回"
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
        {query.isLoading ? (
          <div className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
            <Spinner className="size-4" /> 加载中…
          </div>
        ) : null}

        {query.isError ? (
          <ErrorState
            compact
            title="读取黑名单失败"
            error={query.error}
            onRetry={() => void query.refetch()}
            className="py-4"
          />
        ) : null}

        {query.isSuccess && entries.length === 0 ? (
          <EmptyHint>
            还没有拉黑任何发件人。可以在邮件详情右上角点「拉黑发件人」，或在这里手动添加。
          </EmptyHint>
        ) : null}

        {entries.length > 0 ? (
          <div className="flex flex-col gap-2">
            {entries.map((entry) => (
              <div
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-button-default px-3 py-2"
              >
                <div className="flex min-w-0 flex-col gap-0.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="truncate text-body-medium text-text-primary"
                      dir="ltr"
                    >
                      {labelOf(entry)}
                    </span>
                    <Chip color="gray">{KIND_LABEL[entry.kind]}</Chip>
                  </div>
                  <span className="text-caption-1-regular text-text-tertiary">
                    拉黑于 {formatDateTime(entry.createdAt)}
                  </span>
                </div>
                <Button
                  size="small"
                  variant="ghost"
                  aria-label={`解除拉黑 ${labelOf(entry)}`}
                  onClick={() => setRemoving(entry)}
                >
                  解除
                </Button>
              </div>
            ))}
          </div>
        ) : null}
      </PageSection>

      <AlertDialog
        isOpen={Boolean(removing)}
        onOpenChange={(open) => {
          if (!open) setRemoving(null)
        }}
        title="解除拉黑"
        icon={RiForbidLine}
        variant="default"
        description={
          removing
            ? `解除后，来自「${labelOf(removing)}」的新邮件会恢复接收；已移入回收站的邮件不会自动恢复。`
            : ''
        }
        confirmLabel="解除拉黑"
        cancelLabel="取消"
        pendingLabel="解除中…"
        onConfirm={async () => {
          if (removing) await remove(removing)
        }}
      />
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

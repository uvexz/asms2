import { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { RiFileCopyLine, RiKey2Line, RiRobot2Line } from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { CloseButton } from '#/components/base/buttons/close-button'
import { Chip } from '#/components/base/badges/chip'
import { Input } from '#/components/base/input/input'
import { toast } from '#/components/base/toast/toast'
import { PageSection } from '#/components/application/ui/page-section'
import {
  ScrollFade,
  useScrollFade,
} from '#/components/foundations/scroll-fade/scroll-fade'
import { authClient } from '#/lib/auth-client'
import { buildAgentPrompt } from '#/lib/agent-prompt'
import { queryKeys } from '#/lib/query-keys'

interface AgentApiKeyClient {
  create: (input: {
    name: string
    metadata: Record<string, unknown>
  }) => Promise<{
    data?: { key?: string; id?: string }
    error?: { message?: string }
  }>
}

function agentKeyClient(): AgentApiKeyClient {
  return (authClient as unknown as { apiKey: AgentApiKeyClient }).apiKey
}

export function AgentAccessPanel({ baseUrl }: { baseUrl: string }) {
  const { t } = useTranslation('developer')
  const queryClient = useQueryClient()
  const [name, setName] = useState('')
  const [creating, setCreating] = useState(false)
  const [createdKey, setCreatedKey] = useState<string | null>(null)
  const fade = useScrollFade()

  // 刚创建出真实 Key 时预览内嵌 Key 的版本；关闭或清除后回到占位符模板
  const preview = useMemo(
    () =>
      buildAgentPrompt({
        baseUrl,
        apiKey: createdKey,
      }),
    [baseUrl, createdKey],
  )
  const templatePrompt = useMemo(() => buildAgentPrompt({ baseUrl }), [baseUrl])

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(t('agentAccess.copied'))
    } catch {
      toast.error(t('agentAccess.copyFailed'))
    }
  }

  async function createAgentKey() {
    if (creating) return
    setCreating(true)
    try {
      const label = name.trim() || 'agent'
      const result = await agentKeyClient().create({
        name: label,
        metadata: { scope: 'agent' },
      })
      if (result.error || !result.data?.key) {
        const message = result.error?.message ?? t('agentAccess.createFailed')
        toast.error(
          /SESSION_NOT_FRESH|fresh/i.test(message)
            ? t('apiKey.sessionNotFresh')
            : message,
        )
        return
      }
      setCreatedKey(result.data.key)
      setName('')
      fade.reset()
      // 让下方 API Key 列表立即刷新并显示新的 Agent 标记
      void queryClient.invalidateQueries({
        queryKey: queryKeys.apiKeys,
      })
      toast.success(t('agentAccess.created'))
    } catch {
      toast.error(t('agentAccess.createFailed'))
    } finally {
      setCreating(false)
    }
  }

  return (
    <PageSection
      title={t('agentAccess.title')}
      description={t('agentAccess.description')}
      actions={
        <Button
          size="small"
          variant="secondary"
          leadingIcon={RiFileCopyLine}
          onClick={() => void copyText(templatePrompt)}
        >
          {t('agentAccess.copyTemplate')}
        </Button>
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <Chip color="purple" variant="caption">
          agent-*@domain
        </Chip>
        <Chip color="gray" variant="caption">
          {t('agentAccess.chipLongLived')}
        </Chip>
        <Chip color="gray" variant="caption">
          {t('agentAccess.chipScoped')}
        </Chip>
      </div>

      <div className="mt-4 flex flex-wrap items-end gap-3">
        <Input
          label={t('agentAccess.nameLabel')}
          placeholder={t('agentAccess.namePlaceholder')}
          value={name}
          onChange={setName}
          className="max-w-xs"
          inputDir="ltr"
          autoCorrect="off"
          spellCheck="false"
        />
        <Button
          leadingIcon={RiRobot2Line}
          onClick={() => void createAgentKey()}
          disabled={creating}
        >
          {creating ? t('agentAccess.creating') : t('agentAccess.create')}
        </Button>
      </div>

      {createdKey ? (
        <div className="mt-3 rounded-xl border border-accent-200 bg-accent-50 p-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-caption-1-semibold text-accent-800">
                {t('agentAccess.readyTitle')}
              </p>
              <p className="mt-1 text-caption-1-regular text-accent-800">
                {t('agentAccess.readyHint')}
              </p>
              <code
                className="mt-1 block break-all font-mono text-caption-1-medium text-accent-900"
                dir="ltr"
              >
                {createdKey}
              </code>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                size="small"
                variant="secondary"
                leadingIcon={RiKey2Line}
                onClick={() => void copyText(preview)}
              >
                {t('agentAccess.copyFullWithKey')}
              </Button>
              <CloseButton
                size="xs"
                aria-label={t('agentAccess.dismissKeyAria')}
                onClick={() => setCreatedKey(null)}
              />
            </div>
          </div>
        </div>
      ) : null}

      <div className="mt-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-caption-1-semibold text-text-secondary">
            {createdKey
              ? t('agentAccess.previewWithKey')
              : t('agentAccess.previewTemplate')}
          </span>
          {createdKey ? (
            <Button
              size="xs"
              variant="ghost"
              leadingIcon={RiFileCopyLine}
              onClick={() => void copyText(preview)}
            >
              {t('agentAccess.copyFullWithKey')}
            </Button>
          ) : null}
        </div>
        <div className="relative h-64 overflow-hidden rounded-xl border border-border-button-default bg-background-secondary-default">
          <div
            onScroll={fade.onScroll}
            className="h-full overflow-y-auto p-3"
            tabIndex={0}
          >
            <pre className="whitespace-pre-wrap break-words font-mono text-caption-1-regular text-text-primary">
              {preview}
            </pre>
          </div>
          <ScrollFade
            progress={fade.progress}
            surfaceClassName="from-background-secondary-default"
          />
        </div>
      </div>
    </PageSection>
  )
}

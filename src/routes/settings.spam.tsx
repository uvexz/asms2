import { useEffect, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  RiExternalLinkLine,
  RiRobot2Line,
  RiSaveLine,
  RiTestTubeLine,
} from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import { Input } from '#/components/base/input/input'
import { Select, SelectItem } from '#/components/base/select/select'
import { Switch } from '#/components/base/switch/switch'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import { ErrorState } from '#/components/application/errors/error-state'
import { PageSection } from '#/components/application/ui/page-section'
import { BlocklistSection } from '#/components/settings/spam/blocklist-section'
import { DecisionLogSection } from '#/components/settings/spam/decision-log-section'
import { queryKeys } from '#/lib/query-keys'
import { unwrap } from '#/lib/api'
import { pageHead } from '#/lib/page-title'
import { localizeError } from '#/i18n/errors'
import type { TranslationKey } from '#/i18n/types'
import { SPAM_PROVIDER_PRESETS } from '#/lib/spam-providers'
import type { SpamProviderPreset } from '#/lib/spam-providers'
import {
  getSpamFilterFn,
  saveSpamFilterFn,
  testSpamFilterFn,
} from '#/server/fns/mail'
import type { SpamAction, SpamTestResult } from '#/server/mail/spam'

export const Route = createFileRoute('/settings/spam')({
  head: pageHead('settings:spam.pageTitle'),
  component: SpamPage,
})

const ACTION_KEYS: Record<SpamAction, TranslationKey<'settings'>> = {
  spam: 'spam.actionSpam',
  trash: 'spam.actionTrash',
  archive: 'spam.actionArchive',
  reject: 'spam.actionReject',
}

function SpamPage() {
  const { t } = useTranslation('settings')
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: queryKeys.spamFilter,
    queryFn: async () => unwrap(await getSpamFilterFn()),
    staleTime: 10_000,
  })

  const [enabled, setEnabled] = useState(false)
  const [baseUrl, setBaseUrl] = useState('')
  const [model, setModel] = useState('jev-latest')
  const [apiKey, setApiKey] = useState('')
  const [action, setAction] = useState<SpamAction>('spam')
  const [testResult, setTestResult] = useState<SpamTestResult | null>(null)

  useEffect(() => {
    if (!query.data) return
    setEnabled(query.data.enabled)
    setBaseUrl(query.data.baseUrl ?? '')
    setModel(query.data.model ?? 'jev-latest')
    setAction(query.data.action)
    setApiKey('')
  }, [query.data])

  const saveMutation = useMutation({
    mutationFn: async (input: {
      enabled: boolean
      baseUrl?: string
      model?: string
      action: SpamAction
      apiKey?: string
    }) => unwrap(await saveSpamFilterFn({ data: input })),
    onSuccess: (view) => {
      setApiKey('')
      toast.success(view.enabled ? t('spam.savedEnabled') : t('spam.saved'))
      void queryClient.invalidateQueries({ queryKey: queryKeys.spamFilter })
    },
    onError: (error: Error) => toast.error(localizeError(t, error)),
  })

  const testMutation = useMutation({
    mutationFn: async (input: {
      baseUrl?: string
      model?: string
      apiKey?: string
    }) => unwrap(await testSpamFilterFn({ data: input })),
    onSuccess: (result) => {
      setTestResult(result)
      toast.success(
        t('spam.testSuccess', {
          probability: (result.probability * 100).toFixed(1),
        }),
      )
    },
    onError: (error: Error) => {
      setTestResult(null)
      toast.error(localizeError(t, error))
    },
  })

  const view = query.data
  const hasApiKey = view?.hasApiKey ?? false

  function submit() {
    if (enabled) {
      if (!baseUrl.trim()) {
        toast.error(t('spam.errBaseUrl'))
        return
      }
      if (!model.trim()) {
        toast.error(t('spam.errModel'))
        return
      }
      if (!apiKey.trim() && !hasApiKey) {
        toast.error(t('spam.errApiKey'))
        return
      }
    }
    saveMutation.mutate({
      enabled,
      baseUrl: baseUrl.trim(),
      model: model.trim(),
      action,
      apiKey: apiKey.trim() || undefined,
    })
  }

  function runTest() {
    if (!baseUrl.trim()) {
      toast.error(t('spam.errTestBaseUrl'))
      return
    }
    if (!model.trim()) {
      toast.error(t('spam.errTestModel'))
      return
    }
    if (!apiKey.trim() && !hasApiKey) {
      toast.error(t('spam.errTestApiKey'))
      return
    }
    setTestResult(null)
    testMutation.mutate({
      baseUrl: baseUrl.trim(),
      model: model.trim(),
      apiKey: apiKey.trim() || undefined,
    })
  }

  function applyPreset(preset: SpamProviderPreset) {
    setBaseUrl(preset.baseUrl)
    setModel(preset.model)
    setTestResult(null)
    toast.success(t('spam.presetApplied', { name: preset.name }))
  }

  if (query.isLoading) {
    return (
      <div className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
        <Spinner className="size-4" /> {t('spam.loading')}
      </div>
    )
  }

  if (query.isError) {
    return (
      <ErrorState
        title={t('spam.loadFailed')}
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    )
  }

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-title-2-medium text-text-primary">
          {t('spam.heading')}
        </h2>
        <p className="mt-1 text-body-regular text-text-secondary">
          {t('spam.description')}
        </p>
      </div>

      <PageSection
        title={t('spam.autoBlock')}
        description={t('spam.autoBlockDesc')}
        actions={
          <Chip color={enabled && hasApiKey ? 'lime' : 'gray'}>
            {enabled
              ? view?.configured
                ? t('spam.enabled')
                : t('spam.needsConfig')
              : t('spam.disabled')}
          </Chip>
        }
      >
        <div className="flex flex-col gap-5">
          <Switch isSelected={enabled} onChange={setEnabled}>
            {t('spam.autoSwitch')}
          </Switch>

          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label={t('spam.baseUrl')}
              placeholder="https://api.typesafe.ai"
              value={baseUrl}
              onChange={setBaseUrl}
              inputDir="ltr"
              autoCorrect="off"
              spellCheck="false"
              hint={t('spam.baseUrlHint')}
            />
            <Input
              label={t('spam.model')}
              placeholder="jev-latest"
              value={model}
              onChange={setModel}
              inputDir="ltr"
              autoCorrect="off"
              spellCheck="false"
              hint={t('spam.modelHint')}
            />
            <Input
              label={t('spam.apiKey')}
              type="password"
              placeholder={
                hasApiKey
                  ? t('spam.apiKeySaved', {
                      last4: view?.apiKeyLast4 ?? '****',
                    })
                  : t('spam.apiKeyPlaceholder')
              }
              value={apiKey}
              onChange={setApiKey}
              inputDir="ltr"
              autoCorrect="off"
              spellCheck="false"
              hint={t('spam.apiKeyHint')}
            />
            <Select
              label={t('spam.action')}
              selectedKey={action}
              onSelectionChange={(key) => setAction(key as SpamAction)}
            >
              <SelectItem id="spam">{t('spam.actionSpam')}</SelectItem>
              <SelectItem id="trash">{t('spam.actionTrash')}</SelectItem>
              <SelectItem id="archive">{t('spam.actionArchive')}</SelectItem>
              <SelectItem id="reject">{t('spam.actionReject')}</SelectItem>
            </Select>
          </div>

          <p className="text-pretty text-caption-1-regular text-text-tertiary">
            {t('spam.actionExplain', {
              action: t(ACTION_KEYS[action]),
            })}
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              leadingIcon={RiSaveLine}
              onClick={submit}
              disabled={saveMutation.isPending}
            >
              {saveMutation.isPending ? t('spam.saving') : t('spam.save')}
            </Button>
            <Button
              variant="secondary"
              leadingIcon={RiTestTubeLine}
              onClick={runTest}
              disabled={testMutation.isPending}
            >
              {testMutation.isPending ? t('spam.testing') : t('spam.test')}
            </Button>
          </div>

          {testResult ? (
            <div className="rounded-xl border border-border-button-default bg-background-secondary-default px-3 py-2 text-caption-1-regular text-text-secondary">
              {t('spam.testResult', {
                probability: (testResult.probability * 100).toFixed(1),
                verdict: testResult.spam
                  ? t('spam.verdictSpam')
                  : t('spam.verdictHam'),
                model: testResult.model,
              })}
            </div>
          ) : null}
        </div>
      </PageSection>

      <DecisionLogSection />

      <PageSection
        title={t('spam.presetsTitle')}
        description={t('spam.presetsDesc')}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {SPAM_PROVIDER_PRESETS.map((preset) => (
            <div
              key={preset.id}
              className="flex flex-col gap-2 rounded-2xl border border-border-button-default bg-background-secondary-default p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-body-medium text-text-primary">
                  {preset.name}
                </span>
                <Chip color="lime">{t('spam.free')}</Chip>
              </div>
              <p className="text-caption-1-regular text-text-tertiary">
                {preset.description}
              </p>
              <p className="text-caption-1-regular text-text-secondary">
                {preset.freeNote}
              </p>
              <div className="flex flex-col gap-0.5 break-all text-caption-1-regular text-text-tertiary">
                <span>
                  Base URL: <code dir="ltr">{preset.baseUrl}</code>
                </span>
                <span>
                  {t('spam.model')}: <code dir="ltr">{preset.model}</code>
                </span>
              </div>
              <div className="mt-auto flex flex-wrap gap-2 pt-1">
                <Button
                  size="small"
                  variant="secondary"
                  leadingIcon={RiExternalLinkLine}
                  onClick={() =>
                    window.open(
                      preset.signupUrl,
                      '_blank',
                      'noopener,noreferrer',
                    )
                  }
                >
                  {t('spam.getKey')}
                </Button>
                <Button size="small" onClick={() => applyPreset(preset)}>
                  {t('spam.usePreset')}
                </Button>
              </div>
            </div>
          ))}
        </div>

        <p className="mt-4 rounded-xl border border-border-button-default bg-background-tertiary-default px-3 py-2 text-pretty text-caption-1-regular text-text-tertiary">
          {t('spam.disclaimer')}
        </p>
      </PageSection>

      <BlocklistSection />

      <PageSection
        title={t('spam.integrationTitle')}
        description={t('spam.integrationDesc')}
      >
        <div className="flex flex-col gap-2 text-caption-1-regular text-text-tertiary">
          <p className="flex items-center gap-1.5">
            <RiRobot2Line className="size-4 shrink-0" aria-hidden />
            {t('spam.integration1')}
          </p>
          <p>{t('spam.integration2')}</p>
          <p>{t('spam.integration3')}</p>
        </div>
      </PageSection>
    </div>
  )
}

import { useEffect, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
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
import { queryKeys } from '#/lib/query-keys'
import { unwrap } from '#/lib/api'
import { pageHead } from '#/lib/page-title'
import { SPAM_PROVIDER_PRESETS } from '#/lib/spam-providers'
import type { SpamProviderPreset } from '#/lib/spam-providers'
import {
  getSpamFilterFn,
  saveSpamFilterFn,
  testSpamFilterFn,
} from '#/server/fns/mail'
import type { SpamAction, SpamTestResult } from '#/server/mail/spam'

export const Route = createFileRoute('/settings/spam')({
  head: pageHead('反垃圾 · 个人设置'),
  component: SpamPage,
})

const ACTION_LABEL: Record<SpamAction, string> = {
  spam: '移入垃圾箱',
  trash: '移入回收站',
  archive: '直接归档',
  reject: '拒收（直接丢弃）',
}

function SpamPage() {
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
      toast.success(
        view.enabled ? '反垃圾设置已保存并启用' : '反垃圾设置已保存',
      )
      void queryClient.invalidateQueries({ queryKey: queryKeys.spamFilter })
    },
    onError: (error: Error) => toast.error(error.message),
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
        `测试成功：垃圾邮件概率 ${(result.probability * 100).toFixed(1)}%`,
      )
    },
    onError: (error: Error) => {
      setTestResult(null)
      toast.error(error.message)
    },
  })

  const view = query.data
  const hasApiKey = view?.hasApiKey ?? false

  function submit() {
    if (enabled) {
      if (!baseUrl.trim()) {
        toast.error('开启自动屏蔽前请填写 Base URL')
        return
      }
      if (!model.trim()) {
        toast.error('开启自动屏蔽前请填写模型名称')
        return
      }
      if (!apiKey.trim() && !hasApiKey) {
        toast.error('开启自动屏蔽前请填写 API Key')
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
      toast.error('请先填写 Base URL')
      return
    }
    if (!model.trim()) {
      toast.error('请先填写模型名称')
      return
    }
    if (!apiKey.trim() && !hasApiKey) {
      toast.error('请先填写 API Key')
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
    toast.success(`已填入 ${preset.name} 的配置，补上 API Key 后即可测试`)
  }

  if (query.isLoading) {
    return (
      <div className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
        <Spinner className="size-4" /> 加载中…
      </div>
    )
  }

  if (query.isError) {
    return (
      <ErrorState
        title="读取反垃圾设置失败"
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    )
  }

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-title-2-medium text-text-primary">反垃圾</h2>
        <p className="mt-1 text-body-regular text-text-secondary">
          接入你自己的 TypeSafe 决策模型（System One
          API），在收件时自动判断垃圾邮件，并按你选择的方式处理；手动黑名单也在这里统一管理。
        </p>
      </div>

      <PageSection
        title="自动屏蔽"
        description="保存并启用后，之后收到的邮件会先交给决策模型判定；模型请求失败或超时会自动放行，不影响正常收件。"
        actions={
          <Chip color={enabled && hasApiKey ? 'lime' : 'gray'}>
            {enabled ? (view?.configured ? '已启用' : '待完善配置') : '未启用'}
          </Chip>
        }
      >
        <div className="flex flex-col gap-5">
          <Switch isSelected={enabled} onChange={setEnabled}>
            自动识别并屏蔽垃圾邮件
          </Switch>

          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="Base URL"
              placeholder="https://api.typesafe.ai"
              value={baseUrl}
              onChange={setBaseUrl}
              inputDir="ltr"
              autoCorrect="off"
              spellCheck="false"
              hint="填写 TypeSafe 根地址即可；也可直接填完整 /v1/systemone 地址"
            />
            <Input
              label="模型名称"
              placeholder="jev-latest"
              value={model}
              onChange={setModel}
              inputDir="ltr"
              autoCorrect="off"
              spellCheck="false"
              hint="可用模型见 TypeSafe 的 GET /v1/models"
            />
            <Input
              label="API Key"
              type="password"
              placeholder={
                hasApiKey
                  ? `已保存（末四位 ${view?.apiKeyLast4 ?? '****'}），留空不修改`
                  : '填写 TypeSafe API Key'
              }
              value={apiKey}
              onChange={setApiKey}
              inputDir="ltr"
              autoCorrect="off"
              spellCheck="false"
              hint="密钥仅以密文保存，接口不会回显明文"
            />
            <Select
              label="命中后的处理方式"
              selectedKey={action}
              onSelectionChange={(key) => setAction(key as SpamAction)}
            >
              <SelectItem id="spam">移入垃圾箱</SelectItem>
              <SelectItem id="trash">移入回收站</SelectItem>
              <SelectItem id="archive">直接归档</SelectItem>
              <SelectItem id="reject">拒收（直接丢弃）</SelectItem>
            </Select>
          </div>

          <p className="text-pretty text-caption-1-regular text-text-tertiary">
            当前处理方式：
            <span className="text-text-secondary">{ACTION_LABEL[action]}</span>
            。「拒收」无法向发件人退信，邮件会被直接丢弃并只保留一条系统墓碑记录；其余方式会保留邮件原文，只是改变落地文件夹。
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              leadingIcon={RiSaveLine}
              onClick={submit}
              disabled={saveMutation.isPending}
            >
              {saveMutation.isPending ? '保存中…' : '保存设置'}
            </Button>
            <Button
              variant="secondary"
              leadingIcon={RiTestTubeLine}
              onClick={runTest}
              disabled={testMutation.isPending}
            >
              {testMutation.isPending ? '测试中…' : '测试模型'}
            </Button>
          </div>

          {testResult ? (
            <div className="rounded-xl border border-border-button-default bg-background-secondary-default px-3 py-2 text-caption-1-regular text-text-secondary">
              测试结果：垃圾邮件概率{' '}
              <span className="font-medium text-text-primary tabular-nums">
                {(testResult.probability * 100).toFixed(1)}%
              </span>
              ，判定为
              <span className="font-medium text-text-primary">
                {testResult.spam ? '垃圾邮件' : '正常邮件'}
              </span>
              （模型 {testResult.model}）
            </div>
          ) : null}
        </div>
      </PageSection>

      <PageSection
        title="推荐免费提供商"
        description="以下服务均兼容 System One API，可直接使用；点击「使用此配置」会自动填入 Base URL 与模型"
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
                <Chip color="lime">免费</Chip>
              </div>
              <p className="text-caption-1-regular text-text-tertiary">
                {preset.description}
              </p>
              <p className="text-caption-1-regular text-text-secondary">
                {preset.freeNote}
              </p>
              <div className="flex flex-col gap-0.5 break-all text-caption-1-regular text-text-tertiary">
                <span>
                  Base URL：<code dir="ltr">{preset.baseUrl}</code>
                </span>
                <span>
                  模型：<code dir="ltr">{preset.model}</code>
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
                  获取 Key
                </Button>
                <Button size="small" onClick={() => applyPreset(preset)}>
                  使用此配置
                </Button>
              </div>
            </div>
          ))}
        </div>

        <p className="mt-4 rounded-xl border border-border-button-default bg-background-tertiary-default px-3 py-2 text-pretty text-caption-1-regular text-text-tertiary">
          免责声明：以上免费模型是开发者在网络上随机找到的、可提供免费决策模型的供应商，不代表开发者的推荐，开发者不对邮件内容泄露负责。建议你自行评估供应商的隐私与安全政策，或自行寻找更合适的服务。
        </p>
      </PageSection>

      <BlocklistSection />

      <PageSection
        title="接入说明"
        description="反垃圾依赖 TypeSafe System One API 的 yes/no（noul）判定"
      >
        <div className="flex flex-col gap-2 text-caption-1-regular text-text-tertiary">
          <p className="flex items-center gap-1.5">
            <RiRobot2Line className="size-4 shrink-0" aria-hidden />
            系统会把发件人、主题和正文（截取前 6000
            字符）发送给该模型，询问是否为垃圾邮件。
          </p>
          <p>
            noul 概率 ≥ 0.5
            时判定为垃圾邮件。模型返回异常、超时或格式不符时按非垃圾邮件处理，不会误伤正常来信。
          </p>
          <p>
            Base URL 默认拼接为 <code dir="ltr">/v1/systemone</code>
            ；若你填写的是以 <code dir="ltr">
              /v1
            </code> 结尾的地址，则拼接为 <code dir="ltr">/systemone</code>。
          </p>
        </div>
      </PageSection>
    </div>
  )
}

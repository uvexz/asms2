import { useState } from 'react'

import { Button } from '#/components/base/buttons/button'
import { Input } from '#/components/base/input/input'
import { Modal, ModalBody, ModalFooter, ModalHeader } from '#/components/base/modal/modal'
import { Select, SelectItem } from '#/components/base/select/select'
import { Switch } from '#/components/base/switch/switch'
import { toast } from '#/components/base/toast/toast'
import { adminCreateProviderFn, adminDiscoverProviderDomainsFn } from '#/server/fns/admin'

import { PROVIDER_KINDS } from './constants'
import type { DiscoveredDomain, ProviderKind } from './constants'


export function AddProviderModal({
  open,
  onOpenChange,
  onCreated,
  onDiscovered,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: () => void
  onDiscovered: (
    providerId: string,
    providerLabel: string,
    domains: DiscoveredDomain[],
  ) => void
}) {
  const [kind, setKind] = useState<ProviderKind>('resend')
  const [label, setLabel] = useState('Resend')
  const [apiKey, setApiKey] = useState('')
  const [accountId, setAccountId] = useState('')
  const [apiBaseUrl, setApiBaseUrl] = useState('')
  const [isDefault, setIsDefault] = useState(false)
  const [phase, setPhase] = useState<'idle' | 'saving' | 'discovering'>('idle')

  const meta =
    PROVIDER_KINDS.find((item) => item.id === kind) ?? PROVIDER_KINDS[0]

  function changeKind(next: ProviderKind) {
    const found = PROVIDER_KINDS.find((item) => item.id === next)
    if (!found) return
    // 名称还是预设值时跟着切换，用户改过就保留
    if (PROVIDER_KINDS.some((item) => item.name === label)) {
      setLabel(found.name)
    }
    setKind(next)
  }

  async function submit() {
    if (!apiKey.trim()) {
      toast.error('请填写 API Key')
      return
    }
    if (meta.needsAccountId && !accountId.trim()) {
      toast.error(`${meta.label} 需要填写 Account ID`)
      return
    }
    if (meta.needsBaseUrl && !apiBaseUrl.trim()) {
      toast.error('自定义网关需要填写 API Base URL')
      return
    }
    const providerLabel = label.trim() || meta.name
    setPhase('saving')
    try {
      const result = await adminCreateProviderFn({
        data: {
          kind,
          label: providerLabel,
          apiKey: apiKey.trim(),
          accountId: meta.needsAccountId ? accountId.trim() : null,
          apiBaseUrl: apiBaseUrl.trim() || null,
          isDefaultForSend: isDefault,
        },
      })
      if (!result.ok) {
        toast.error(result.error.message)
        return
      }

      toast.success('服务商已添加')
      onCreated()

      // 保存成功后立刻按账号读一次域名，失败不阻塞服务商创建
      setPhase('discovering')
      const discovered = await adminDiscoverProviderDomainsFn({
        data: { providerConfigId: result.data.id },
      })
      setApiKey('')
      setAccountId('')
      setApiBaseUrl('')
      onOpenChange(false)

      if (!discovered.ok) {
        toast.error(`未能自动发现域名：${discovered.error.message}`)
        return
      }
      onDiscovered(result.data.id, providerLabel, discovered.data.domains)
    } catch {
      toast.error('保存失败，请检查网络后重试')
    } finally {
      setPhase('idle')
    }
  }

  return (
    <Modal isOpen={open} onOpenChange={onOpenChange}>
      {(renderProps) => (
        <>
          <ModalHeader
            title="添加服务商"
            description="密钥将加密保存，后续界面仅展示末四位用于核对（详细接入步骤可参考项目文档）"
          />
          <ModalBody className="flex flex-col gap-4">
            <Select
              label="类型"
              selectedKey={kind}
              onSelectionChange={(key) => changeKind(key as ProviderKind)}
            >
              {PROVIDER_KINDS.map((item) => (
                <SelectItem key={item.id} id={item.id}>
                  {item.label}
                </SelectItem>
              ))}
            </Select>
            <Input label="名称" value={label} onChange={setLabel} />
            <Input
              label="API Key"
              placeholder={meta.keyPlaceholder}
              type="password"
              value={apiKey}
              onChange={setApiKey}
              inputDir="ltr"
              hint="保存后不可查看完整密钥，仅显示末四位"
            />
            {meta.needsAccountId ? (
              <Input
                label="Account ID"
                placeholder="00000000-0000-0000-0000-000000000000"
                value={accountId}
                onChange={setAccountId}
                inputDir="ltr"
                hint="AhaSend 控制台 → 设置里的账号 UUID，用于识别你的接入账号"
              />
            ) : null}
            <Input
              label="API Base URL"
              placeholder="https://mail.example.com"
              value={apiBaseUrl}
              onChange={setApiBaseUrl}
              inputDir="ltr"
              hint={
                meta.needsBaseUrl
                  ? '必填：兼容 Resend 协议的服务地址'
                  : '可选：留空则使用官方默认地址；使用自建或代理服务时可在此填写'
              }
            />
            <p className="text-caption-1-regular text-text-tertiary">
              {meta.hint}
            </p>
            <label className="flex items-center justify-between gap-2">
              <span className="text-body-regular text-text-secondary">
                设为默认发件服务商
              </span>
              <Switch isSelected={isDefault} onChange={setIsDefault} />
            </label>
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={renderProps.close}>
              取消
            </Button>
            <Button onClick={submit} disabled={phase !== 'idle'}>
              {phase === 'saving'
                ? '保存中…'
                : phase === 'discovering'
                  ? '同步域名…'
                  : '保存'}
            </Button>
          </ModalFooter>
        </>
      )}
    </Modal>
  )
}

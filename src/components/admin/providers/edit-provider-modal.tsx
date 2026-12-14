import { useEffect, useState } from 'react'

import { Button } from '#/components/base/buttons/button'
import { Input } from '#/components/base/input/input'
import { Modal, ModalBody, ModalFooter, ModalHeader } from '#/components/base/modal/modal'
import { Select, SelectItem } from '#/components/base/select/select'
import { Switch } from '#/components/base/switch/switch'
import { toast } from '#/components/base/toast/toast'
import { adminUpdateProviderFn } from '#/server/fns/admin'

import type { ProviderRow } from './constants'


export function EditProviderModal({
  provider,
  onOpenChange,
  onSaved,
}: {
  provider: ProviderRow | null
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}) {
  const [label, setLabel] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [apiBaseUrl, setApiBaseUrl] = useState('')
  const [accountId, setAccountId] = useState('')
  const [status, setStatus] = useState<'active' | 'invalid' | 'disabled'>(
    'active',
  )
  const [isDefault, setIsDefault] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!provider) return
    setLabel(provider.label)
    setApiKey('')
    setApiBaseUrl(provider.apiBaseUrl ?? '')
    setAccountId(provider.externalAccountId ?? '')
    setStatus(
      provider.status === 'invalid' || provider.status === 'disabled'
        ? provider.status
        : 'active',
    )
    setIsDefault(provider.isDefaultForSend)
  }, [provider])

  async function submit() {
    if (!provider) return
    if (!label.trim()) {
      toast.error('请填写名称')
      return
    }
    setSaving(true)
    try {
      const result = await adminUpdateProviderFn({
        data: {
          id: provider.id,
          label: label.trim(),
          apiBaseUrl: apiBaseUrl.trim() || null,
          accountId: accountId.trim() || null,
          status,
          isDefaultForSend: isDefault,
          ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        },
      })
      if (!result.ok) {
        toast.error(result.error.message)
        return
      }
      toast.success('服务商已更新')
      setApiKey('')
      onOpenChange(false)
      onSaved()
    } catch {
      toast.error('保存失败，请检查网络后重试')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      isOpen={Boolean(provider)}
      onOpenChange={(next) => {
        if (!next) onOpenChange(false)
      }}
    >
      {({ close }) => (
        <>
          <ModalHeader
            title="编辑服务商"
            description="API Key 留空表示不修改；界面只显示末四位"
          />
          <ModalBody className="flex flex-col gap-4">
            <Input label="名称" value={label} onChange={setLabel} />
            <Input
              label="API Key"
              type="password"
              placeholder={
                provider?.apiKeyLast4
                  ? `已保存（末四位 ${provider.apiKeyLast4}），留空不修改`
                  : '填写新的 API Key'
              }
              value={apiKey}
              onChange={setApiKey}
              inputDir="ltr"
            />
            <Input
              label="API Base URL"
              placeholder="https://mail.example.com"
              value={apiBaseUrl}
              onChange={setApiBaseUrl}
              inputDir="ltr"
              hint="可选；留空则使用服务商官方默认地址"
            />
            <Input
              label="Account ID"
              placeholder="AhaSend 账号 UUID；其它服务商可留空"
              value={accountId}
              onChange={setAccountId}
              inputDir="ltr"
              hint="AhaSend 必填；Plunk 可选填 projectId"
            />
            <Select
              label="状态"
              selectedKey={status}
              onSelectionChange={(key) =>
                setStatus(key as 'active' | 'invalid' | 'disabled')
              }
            >
              <SelectItem id="active">正常</SelectItem>
              <SelectItem id="invalid">标记为无效</SelectItem>
              <SelectItem id="disabled">停用</SelectItem>
            </Select>
            <label className="flex items-center justify-between gap-2">
              <span className="text-body-regular text-text-secondary">
                设为默认发件服务商
              </span>
              <Switch isSelected={isDefault} onChange={setIsDefault} />
            </label>
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={close}>
              取消
            </Button>
            <Button onClick={() => void submit()} disabled={saving}>
              {saving ? '保存中…' : '保存'}
            </Button>
          </ModalFooter>
        </>
      )}
    </Modal>
  )
}

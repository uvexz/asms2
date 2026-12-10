import { useEffect, useState } from 'react'

import { Button } from '#/components/base/buttons/button'
import { Input } from '#/components/base/input/input'
import { Modal, ModalBody, ModalFooter, ModalHeader } from '#/components/base/modal/modal'
import { Switch } from '#/components/base/switch/switch'
import { toast } from '#/components/base/toast/toast'
import { adminUpdateWebhookFn } from '#/server/fns/admin'

import type { WebhookRow } from './constants'


export function EditWebhookModal({
  webhook,
  onOpenChange,
  onSaved,
}: {
  webhook: WebhookRow | null
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}) {
  const [label, setLabel] = useState('')
  const [secret, setSecret] = useState('')
  const [enabled, setEnabled] = useState(true)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!webhook) return
    setLabel(webhook.label)
    setSecret('')
    setEnabled(webhook.enabled)
  }, [webhook])

  async function submit() {
    if (!webhook) return
    if (!label.trim()) {
      toast.error('请填写名称')
      return
    }
    setSaving(true)
    const result = await adminUpdateWebhookFn({
      data: {
        id: webhook.id,
        label: label.trim(),
        enabled,
        ...(secret.trim() ? { signingSecret: secret.trim() } : {}),
      },
    })
    setSaving(false)
    if (!result.ok) {
      toast.error(result.error.message)
      return
    }
    toast.success('Webhook 已更新')
    setSecret('')
    onOpenChange(false)
    onSaved()
  }

  return (
    <Modal
      isOpen={Boolean(webhook)}
      onOpenChange={(next) => {
        if (!next) onOpenChange(false)
      }}
    >
      {({ close }) => (
        <>
          <ModalHeader
            title="编辑 Webhook 端点"
            description="签名密钥留空表示不修改"
          />
          <ModalBody className="flex flex-col gap-4">
            <Input label="名称" value={label} onChange={setLabel} />
            <Input
              label="签名密钥"
              type="password"
              placeholder={webhook?.hasSecret ? '已保存，留空不修改' : ''}
              value={secret}
              onChange={setSecret}
              inputDir="ltr"
            />
            <label className="flex items-center justify-between gap-2">
              <span className="text-body-regular text-text-secondary">
                启用该端点
              </span>
              <Switch isSelected={enabled} onChange={setEnabled} />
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

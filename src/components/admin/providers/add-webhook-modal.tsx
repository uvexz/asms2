import { useEffect, useRef, useState } from 'react'

import { Button } from '#/components/base/buttons/button'
import { Input } from '#/components/base/input/input'
import { Modal, ModalBody, ModalFooter, ModalHeader } from '#/components/base/modal/modal'
import { Select, SelectItem } from '#/components/base/select/select'
import { Spinner } from '#/components/base/spinner/spinner'
import { toast } from '#/components/base/toast/toast'
import { Divider } from '#/components/base/divider/divider'
import { CopyButton } from '#/components/application/ui/copy-button'
import { adminCreateWebhookFn, adminReserveWebhookIdFn } from '#/server/fns/admin'



export function AddWebhookModal({
  open,
  onOpenChange,
  providers,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  providers: { id: string; label: string; kind: string }[]
  onCreated: () => void
}) {
  const [providerId, setProviderId] = useState<string | null>(null)
  const [label, setLabel] = useState('收件回调')
  const [secret, setSecret] = useState('')
  const [loading, setLoading] = useState(false)
  // 打开弹窗先向服务端预生成一个端点 ID:服务商控制台要求先填回调地址,
  // 而签名密钥要等那边创建完才能拿到,所以这里只展示地址、不落库。
  const [reservedId, setReservedId] = useState<string | null>(null)
  const [reserving, setReserving] = useState(false)
  const [reserveError, setReserveError] = useState<string | null>(null)
  const [reserveAttempt, setReserveAttempt] = useState(0)
  const [origin, setOrigin] = useState('')
  // 关掉再快速打开时,丢弃上一次仍在途的预生成结果
  const reserveRequest = useRef(0)

  useEffect(() => {
    setOrigin(window.location.origin)
  }, [])

  useEffect(() => {
    if (!open) return
    const request = ++reserveRequest.current
    setReservedId(null)
    setReserveError(null)
    setReserving(true)
    void (async () => {
      const result = await adminReserveWebhookIdFn()
      if (reserveRequest.current !== request) return
      setReserving(false)
      if (!result.ok) {
        setReserveError(result.error.message)
        return
      }
      setReservedId(result.data.id)
    })()
  }, [open, reserveAttempt])

  const selectedKind =
    providers.find((item) => item.id === providerId)?.kind ?? 'resend'
  const callbackUrl =
    reservedId && providerId
      ? `${origin}/api/webhooks/${selectedKind}/${reservedId}`
      : ''
  const secretHint =
    selectedKind === 'ahasend'
      ? 'AhaSend：事件用 aha-whsec-，入站路由用 aha-rsec-（原文粘贴，不要解码）'
      : selectedKind === 'unitpost'
        ? 'UnitPost：端点详情里的 svix 密钥，形如 whsec_...'
        : selectedKind === 'groundmail'
          ? 'Groundmail：创建端点时只返回一次的 secret，形如 whsec_...（原文粘贴，不要解码）'
          : selectedKind === 'mailtrap'
            ? 'Mailtrap：Webhook 详情里的 signing secret，32 位十六进制，原文粘贴'
            : selectedKind === 'plunk'
              ? 'Plunk：没有签名，填你在工作流 Webhook 步骤里自己写的 X-Plunk-Secret 值（原文粘贴）'
              : selectedKind === 'reloop'
                ? 'Reloop：Webhook 详情里的签名密钥，形如 whsec_...（原文粘贴，不要解码）'
                : 'Resend：Webhook 详情页的 Signing Secret，形如 whsec_...'

  async function submit() {
    if (!providerId || !secret.trim()) {
      toast.error('请选择服务商并填写签名密钥')
      return
    }
    if (!reservedId) {
      toast.error('回调地址尚未生成,请稍候或点击重试')
      return
    }
    setLoading(true)
    try {
      const result = await adminCreateWebhookFn({
        data: {
          id: reservedId,
          providerConfigId: providerId,
          label: label.trim() || '收件回调',
          signingSecret: secret.trim(),
        },
      })
      if (!result.ok) {
        toast.error(result.error.message)
        return
      }
      toast.success('端点已创建,回调地址已生效')
      setSecret('')
      onCreated()
      onOpenChange(false)
    } catch {
      toast.error('创建失败，请检查网络后重试')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Modal isOpen={open} onOpenChange={onOpenChange}>
      {(renderProps) => (
        <>
          <ModalHeader
            title="新建 Webhook 端点"
            description="打开窗口时会预生成专属回调地址;先复制到服务商控制台创建 Webhook,再把拿到的签名密钥填回这里保存。关闭窗口后未保存的地址不会保留"
          />
          <ModalBody className="flex flex-col gap-4">
            <Select
              label="服务商"
              placeholder="选择服务商"
              selectedKey={providerId}
              onSelectionChange={(key) => setProviderId(String(key))}
            >
              {providers.map((item) => (
                <SelectItem key={item.id} id={item.id} textValue={item.label}>
                  {item.label}
                </SelectItem>
              ))}
            </Select>
            <Input label="名称" value={label} onChange={setLabel} />
            <div className="flex flex-col gap-2 rounded-lg bg-background-secondary-default px-3 py-2">
              <span className="text-caption-1-regular text-text-tertiary">
                回调地址(先复制到服务商控制台创建 Webhook)
              </span>
              {reservedId ? (
                providerId ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <code
                      dir="ltr"
                      className="min-w-0 break-all font-mono text-caption-1-medium text-text-secondary"
                    >
                      {callbackUrl}
                    </code>
                    <CopyButton
                      text={callbackUrl}
                      size="xs"
                      successMessage="回调地址已复制"
                    />
                  </div>
                ) : (
                  <p className="text-caption-1-regular text-text-tertiary">
                    选择服务商后显示完整地址
                  </p>
                )
              ) : reserving ? (
                <span className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
                  <Spinner className="size-4" />
                  正在生成回调地址...
                </span>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-caption-1-regular text-text-error-primary">
                    {reserveError ?? '回调地址生成失败'}
                  </span>
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={() => setReserveAttempt((value) => value + 1)}
                  >
                    重试
                  </Button>
                </div>
              )}
            </div>
            <Input
              label="签名密钥"
              placeholder="whsec_..."
              type="password"
              value={secret}
              onChange={setSecret}
              inputDir="ltr"
              hint={secretHint}
            />
            <Divider />
            <p className="text-caption-1-regular text-text-tertiary">
              建议在服务商控制台仅勾选邮件接收与投递状态事件，以减少无效请求干扰。
            </p>
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={renderProps.close}>
              取消
            </Button>
            <Button onClick={submit} disabled={loading || !reservedId}>
              {loading ? '创建中…' : '创建'}
            </Button>
          </ModalFooter>
        </>
      )}
    </Modal>
  )
}

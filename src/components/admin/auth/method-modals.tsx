import { useEffect, useState } from 'react'

import { Button } from '#/components/base/buttons/button'
import { Input } from '#/components/base/input/input'
import {
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from '#/components/base/modal/modal'
import { Select, SelectItem } from '#/components/base/select/select'
import { toast } from '#/components/base/toast/toast'
import {
  adminCreateLoginMethodFn,
  adminUpdateLoginMethodFn,
} from '#/server/fns/admin'

import { METHOD_META, isOAuth, methodMeta } from './constants'
import type { LoginMethodKind, LoginMethodRow } from './constants'
import { CallbackUrl } from './callback-url'

export function AddMethodModal({
  open,
  onOpenChange,
  available,
  baseUrl,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  available: LoginMethodKind[]
  baseUrl: string
  onCreated: () => void
}) {
  const [kind, setKind] = useState<LoginMethodKind>('google')
  const [providerId, setProviderId] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [clientId, setClientId] = useState('')
  const [secret, setSecret] = useState('')
  const [issuer, setIssuer] = useState('')
  const [scopes, setScopes] = useState('')
  const [saving, setSaving] = useState(false)

  const fallback: LoginMethodKind | undefined = available.at(0)
  const selected: LoginMethodKind | undefined = available.includes(kind)
    ? kind
    : fallback
  const meta = selected ? methodMeta(selected) : methodMeta('google')
  const isOidc = selected === 'oidc'

  function reset() {
    setProviderId('')
    setDisplayName('')
    setClientId('')
    setSecret('')
    setIssuer('')
    setScopes('')
  }

  async function submit() {
    if (!selected) return
    if (isOAuth(selected)) {
      if (isOidc && !providerId.trim()) {
        toast.error('请填写回调标识')
        return
      }
      if (
        isOidc &&
        !/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(providerId)
      ) {
        toast.error('回调标识只能包含小写字母、数字和中划线，长度 1–40')
        return
      }
      if (!clientId.trim()) {
        toast.error('请填写 Client ID')
        return
      }
      if (!secret.trim()) {
        toast.error('请填写 Client Secret')
        return
      }
      if (isOidc && !issuer.trim()) {
        toast.error('请填写 OIDC Issuer')
        return
      }
      if (isOidc && !displayName.trim()) {
        toast.error('请填写名称')
        return
      }
    }

    setSaving(true)
    try {
      const result = await adminCreateLoginMethodFn({
        data: {
          kind: selected,
          providerId: isOidc ? providerId.trim() : undefined,
          displayName: displayName.trim() || undefined,
          clientId: isOAuth(selected) ? clientId.trim() : null,
          clientSecret: isOAuth(selected) ? secret.trim() : undefined,
          issuer: isOidc ? issuer.trim() : null,
          scopes: scopes.trim() || null,
        },
      })
      if (!result.ok) {
        toast.error(result.error.message)
        return
      }
      toast.success('登录方式已添加')
      reset()
      onOpenChange(false)
      onCreated()
    } catch {
      toast.error('保存失败，请检查网络后重试')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      isOpen={open}
      onOpenChange={(next) => {
        if (!next) reset()
        onOpenChange(next)
      }}
      size="md"
    >
      {({ close }) => (
        <>
          <ModalHeader
            title="添加登录方式"
            description="保存后立即生效，用户登录页将同步展示该方式"
          />
          <ModalBody className="flex flex-col gap-3">
            <Select
              label="类型"
              selectedKey={selected ?? null}
              onSelectionChange={(key) => {
                setKind(key as LoginMethodKind)
                setProviderId('')
              }}
            >
              {available.map((id) => (
                <SelectItem key={id} id={id}>
                  {METHOD_META[id].label}
                </SelectItem>
              ))}
            </Select>

            <p className="text-caption-1-regular text-text-tertiary">
              {meta.hint}
            </p>

            {isOAuth(selected ?? '') ? (
              <>
                {isOidc ? (
                  <>
                    <Input
                      label="名称"
                      placeholder="例如：公司 SSO"
                      value={displayName}
                      onChange={setDisplayName}
                      isRequired
                    />
                    <Input
                      label="回调标识"
                      placeholder="company-sso"
                      value={providerId}
                      onChange={(value) =>
                        setProviderId(
                          value.toLowerCase().replace(/[^a-z0-9-]/g, ''),
                        )
                      }
                      inputDir="ltr"
                      isRequired
                    />
                    <CallbackUrl
                      providerId={providerId || 'your-id'}
                      baseUrl={baseUrl}
                    />
                    <Input
                      label="Issuer"
                      placeholder="https://id.example.com"
                      value={issuer}
                      onChange={setIssuer}
                      inputDir="ltr"
                      hint="填写服务商基础地址，系统将自动读取 OIDC 发现配置（/.well-known/openid-configuration）"
                      isRequired
                    />
                  </>
                ) : null}
                {isOidc ? null : (
                  <CallbackUrl providerId={selected ?? ''} baseUrl={baseUrl} />
                )}
                <Input
                  label="Client ID"
                  value={clientId}
                  onChange={setClientId}
                  inputDir="ltr"
                  isRequired
                />
                <Input
                  label="Client Secret"
                  type="password"
                  value={secret}
                  onChange={setSecret}
                  inputDir="ltr"
                  hint="保存后不可回显"
                  isRequired
                />
                <Input
                  label="Scopes（可选）"
                  placeholder="openid email profile"
                  value={scopes}
                  onChange={setScopes}
                  inputDir="ltr"
                />
              </>
            ) : null}
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={close}>
              取消
            </Button>
            <Button onClick={() => void submit()} disabled={saving}>
              {saving ? '保存中…' : '添加'}
            </Button>
          </ModalFooter>
        </>
      )}
    </Modal>
  )
}

/* -------------------------------------------------------------- edit modal */

export function EditMethodModal({
  method,
  baseUrl,
  onOpenChange,
  onSaved,
}: {
  method: LoginMethodRow | null
  baseUrl: string
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}) {
  const [displayName, setDisplayName] = useState('')
  const [clientId, setClientId] = useState('')
  const [secret, setSecret] = useState('')
  const [issuer, setIssuer] = useState('')
  const [scopes, setScopes] = useState('')
  const [saving, setSaving] = useState(false)

  const meta = method ? methodMeta(method.kind) : null
  const isOidc = method?.kind === 'oidc'

  useEffect(() => {
    if (!method) return
    setDisplayName(method.displayName)
    setClientId(method.clientId ?? '')
    setIssuer(method.issuer ?? '')
    setScopes(method.scopes ?? '')
    setSecret('')
  }, [method])

  async function submit() {
    if (!method) return
    setSaving(true)
    const result = await adminUpdateLoginMethodFn({
      data: {
        id: method.id,
        displayName: displayName.trim() || undefined,
        clientId: isOAuth(method.kind) ? clientId.trim() || null : undefined,
        clientSecret: secret.trim() || undefined,
        issuer: isOidc ? issuer.trim() || null : undefined,
        scopes: scopes.trim() || null,
      },
    })
    setSaving(false)
    if (!result.ok) {
      toast.error(result.error.message)
      return
    }
    toast.success('登录方式已更新')
    setSecret('')
    onOpenChange(false)
    onSaved()
  }

  return (
    <Modal
      isOpen={Boolean(method)}
      onOpenChange={(next) => {
        if (!next) onOpenChange(false)
      }}
      size="md"
    >
      {({ close }) => (
        <>
          <ModalHeader
            title={`编辑 ${meta?.label ?? '登录方式'}`}
            description="Client Secret 留空表示不修改"
          />
          <ModalBody className="flex flex-col gap-3">
            <Input label="名称" value={displayName} onChange={setDisplayName} />
            {method && isOAuth(method.kind) ? (
              <CallbackUrl providerId={method.providerId} baseUrl={baseUrl} />
            ) : null}
            <Input
              label="Client ID"
              value={clientId}
              onChange={setClientId}
              inputDir="ltr"
            />
            <Input
              label="Client Secret"
              type="password"
              placeholder={method?.hasSecret ? '已保存，留空不修改' : ''}
              value={secret}
              onChange={setSecret}
              inputDir="ltr"
            />
            {isOidc ? (
              <Input
                label="Issuer"
                value={issuer}
                onChange={setIssuer}
                inputDir="ltr"
                hint="填写服务商基础地址，系统将自动读取 OIDC 发现配置（/.well-known/openid-configuration）"
              />
            ) : null}
            <Input
              label="Scopes（可选）"
              value={scopes}
              onChange={setScopes}
              inputDir="ltr"
            />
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

import { useState } from 'react'
import { RiAddLine, RiCloseLine } from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Input } from '#/components/base/input/input'
import { Switch } from '#/components/base/switch/switch'
import { EmptyHint } from '#/components/admin/ui'
import {
  MAX_REGISTRATION_DOMAINS,
  normalizeEmailDomain,
} from '#/lib/email-domain'

export interface EmailDomainWhitelistState {
  enabled: boolean
  domains: string[]
}

/**
 * 邮箱密码注册的域名白名单。
 *
 * 每次操作立即落库（与上面的开关一致），管理员不会因为忘记点保存而丢配置。
 * 空列表时禁止开启：服务端也会拒绝，这里只是提前给出提示。
 */
export function DomainWhitelistPanel({
  whitelist,
  saving,
  onSave,
}: {
  whitelist: EmailDomainWhitelistState
  saving: boolean
  onSave: (enabled: boolean, domains: string[]) => Promise<boolean>
}) {
  const [draft, setDraft] = useState('')
  const [draftError, setDraftError] = useState<string | null>(null)

  async function add() {
    const raw = draft.trim()
    if (!raw || saving) return
    const domain = normalizeEmailDomain(raw)
    if (!domain) {
      setDraftError('请填写 example.com 或 @example.com 形式的域名')
      return
    }
    if (whitelist.domains.includes(domain)) {
      setDraftError('该域名已在白名单中')
      return
    }
    if (whitelist.domains.length >= MAX_REGISTRATION_DOMAINS) {
      setDraftError(`最多添加 ${MAX_REGISTRATION_DOMAINS} 个域名`)
      return
    }
    setDraftError(null)
    const ok = await onSave(whitelist.enabled, [...whitelist.domains, domain])
    if (ok) setDraft('')
  }

  return (
    <div className="flex flex-col gap-2 border-t border-separator-border pt-3">
      <label className="flex items-center justify-between gap-2">
        <span className="text-body-regular text-text-secondary">
          邮箱后缀白名单
        </span>
        <Switch
          isSelected={whitelist.enabled}
          onChange={(value) => void onSave(value, whitelist.domains)}
          isDisabled={saving}
          aria-label="启用邮箱后缀白名单"
        />
      </label>
      <p className="text-caption-1-regular text-text-tertiary">
        {whitelist.enabled
          ? '已开启：只有下列域名的邮箱可以注册新账号，已有账号登录不受影响。'
          : '未开启：任意邮箱后缀都可以注册。开启后仅白名单内的域名可以注册。'}
        域名为精确匹配，子域名（如 mail.example.com）需要单独添加。
      </p>

      <form
        className="flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void add()
        }}
      >
        <Input
          label="添加允许的域名"
          placeholder="example.com"
          value={draft}
          onChange={(value) => {
            setDraft(value)
            setDraftError(null)
          }}
          inputDir="ltr"
          isDisabled={saving}
          isInvalid={Boolean(draftError)}
          errorMessage={draftError ?? undefined}
          className="flex-1"
        />
        <Button
          type="submit"
          variant="secondary"
          leadingIcon={RiAddLine}
          disabled={saving || !draft.trim()}
        >
          添加
        </Button>
      </form>

      {whitelist.domains.length === 0 ? (
        <EmptyHint>
          还没有允许的域名。至少添加一个域名后才能开启白名单。
        </EmptyHint>
      ) : (
        <div className="flex flex-wrap gap-2">
          {whitelist.domains.map((domain) => (
            <span
              key={domain}
              className="inline-flex items-center gap-1 rounded-md bg-background-secondary-default py-1 ps-2 pe-1 text-caption-1-medium text-text-secondary"
            >
              <span dir="ltr">@{domain}</span>
              <Button
                variant="ghost"
                size="xs"
                aria-label={`移除 @${domain}`}
                disabled={saving}
                onClick={() => {
                  void onSave(
                    whitelist.enabled,
                    whitelist.domains.filter((item) => item !== domain),
                  )
                }}
              >
                <RiCloseLine className="size-3.5" aria-hidden />
              </Button>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

/* --------------------------------------------------------------- add modal */


import { useState } from 'react'
import { useTranslation } from 'react-i18next'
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
  const { t } = useTranslation('admin')
  const [draft, setDraft] = useState('')
  const [draftError, setDraftError] = useState<string | null>(null)

  async function add() {
    const raw = draft.trim()
    if (!raw || saving) return
    const domain = normalizeEmailDomain(raw)
    if (!domain) {
      setDraftError(t('authAdmin.whitelistErrFormat'))
      return
    }
    if (whitelist.domains.includes(domain)) {
      setDraftError(t('authAdmin.whitelistErrDuplicate'))
      return
    }
    if (whitelist.domains.length >= MAX_REGISTRATION_DOMAINS) {
      setDraftError(
        t('authAdmin.whitelistErrMax', { max: MAX_REGISTRATION_DOMAINS }),
      )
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
          {t('authAdmin.whitelistLabel')}
        </span>
        <Switch
          isSelected={whitelist.enabled}
          onChange={(value) => void onSave(value, whitelist.domains)}
          isDisabled={saving}
          aria-label={t('authAdmin.whitelistLabel')}
        />
      </label>
      <p className="text-caption-1-regular text-text-tertiary">
        {whitelist.enabled
          ? t('authAdmin.whitelistOn')
          : t('authAdmin.whitelistOff')}
        {t('authAdmin.whitelistExact')}
      </p>

      <form
        className="flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void add()
        }}
      >
        <Input
          label={t('authAdmin.addDomainLabel')}
          placeholder={t('authAdmin.domainPlaceholder')}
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
          {t('authAdmin.add')}
        </Button>
      </form>

      {whitelist.domains.length === 0 ? (
        <EmptyHint>
          {t('authAdmin.emptyDomains')}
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
                aria-label={t('authAdmin.removeDomain', { domain })}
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


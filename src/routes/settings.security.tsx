import { createFileRoute } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { DangerZoneSection } from '#/components/settings/security/danger-zone-section'
import { PasswordSection } from '#/components/settings/security/password-section'
import { SecuritySection } from '#/components/settings/security/security-section'
import { SessionsSection } from '#/components/settings/security/sessions-section'
import { SsoSection } from '#/components/settings/security/sso-section'
import { pageHead } from '#/lib/page-title'

export const Route = createFileRoute('/settings/security')({
  // OAuth 绑定回调会带 linked / error，用完即清
  validateSearch: (search: Record<string, unknown>) => {
    const result: { linked?: string; error?: string } = {}
    if (typeof search.linked === 'string') result.linked = search.linked
    if (typeof search.error === 'string') result.error = search.error
    return result
  },
  head: pageHead('settings:security.pageTitle'),
  component: SecurityPage,
})

function SecurityPage() {
  const { t } = useTranslation('settings')
  const { session } = Route.useRouteContext()

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-title-2-medium text-text-primary">
          {t('security.heading')}
        </h2>
        <p className="mt-1 break-all text-body-regular text-text-secondary">
          {session?.email}
        </p>
      </div>

      <SecuritySection />

      <PasswordSection />

      <SessionsSection />

      <SsoSection />

      <DangerZoneSection />
    </div>
  )
}

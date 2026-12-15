import { createFileRoute, getRouteApi, Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import {
  LegalList,
  LegalNotice,
  LegalP,
  LegalPage,
} from '#/components/marketing/legal-page'
import type { LegalSection } from '#/components/marketing/legal-page'
import { pageHead } from '#/lib/page-title'
import type { ArrayTranslationKey } from '#/i18n/types'

const rootApi = getRouteApi('__root__')

export const Route = createFileRoute('/privacy')({
  head: pageHead('marketing:privacy.title'),
  component: PrivacyPage,
})

function PrivacyPage() {
  const { site } = rootApi.useLoaderData()
  const { t } = useTranslation('marketing')
  const list = (key: ArrayTranslationKey<'marketing'>): string[] =>
    t(key, { returnObjects: true }) as unknown as string[]

  const sections: LegalSection[] = [
    {
      id: 'who',
      title: t('privacy.whoTitle'),
      body: (
        <>
          <LegalP>{t('privacy.whoP1', { site: site.siteName })}</LegalP>
          <LegalP>{t('privacy.whoP2')}</LegalP>
        </>
      ),
    },
    {
      id: 'collect',
      title: t('privacy.collectTitle'),
      body: (
        <>
          <LegalP>{t('privacy.collectP1')}</LegalP>
          <LegalList items={list('privacy.collectList')} />
          <LegalP>{t('privacy.collectP2')}</LegalP>
        </>
      ),
    },
    {
      id: 'why',
      title: t('privacy.whyTitle'),
      body: <LegalList items={list('privacy.whyList')} />,
    },
    {
      id: 'processors',
      title: t('privacy.processorsTitle'),
      body: (
        <>
          <LegalP>{t('privacy.processorsP1')}</LegalP>
          <LegalList items={list('privacy.processorsList')} />
          <LegalNotice>{t('privacy.processorsNotice')}</LegalNotice>
        </>
      ),
    },
    {
      id: 'retention',
      title: t('privacy.retentionTitle'),
      body: (
        <>
          <LegalP>{t('privacy.retentionP1')}</LegalP>
          <LegalList
            items={list('privacy.retentionList').map((item) =>
              item
                .replace('{{ttl}}', String(site.tempTtlMinutes))
                .replace('{{trash}}', String(site.trashRetentionDays))
                .replace('{{orphan}}', String(site.orphanRetentionDays))
                .replace(
                  '{{deleted}}',
                  String(site.deletedMailboxRetentionDays),
                ),
            )}
          />
          <LegalP>{t('privacy.retentionP2')}</LegalP>
        </>
      ),
    },
    {
      id: 'security',
      title: t('privacy.securityTitle'),
      body: (
        <>
          <LegalList items={list('privacy.securityList')} />
          <LegalP>{t('privacy.securityP1')}</LegalP>
        </>
      ),
    },
    {
      id: 'rights',
      title: t('privacy.rightsTitle'),
      body: (
        <>
          <LegalList items={list('privacy.rightsList')} />
          <LegalP>{t('privacy.rightsP1')}</LegalP>
        </>
      ),
    },
    {
      id: 'cookies',
      title: t('privacy.cookiesTitle'),
      body: (
        <>
          <LegalP>{t('privacy.cookiesP1')}</LegalP>
          <LegalP>{t('privacy.cookiesP2')}</LegalP>
        </>
      ),
    },
    {
      id: 'changes',
      title: t('privacy.changesTitle'),
      body: (
        <>
          <LegalP>
            {t('privacy.changesP1')}
            {site.contactEmail ? (
              <>
                {' '}
                <a
                  href={`mailto:${site.contactEmail}`}
                  dir="ltr"
                  className="rounded-sm font-mono text-accent-600 underline-offset-3 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                >
                  {site.contactEmail}
                </a>{' '}
              </>
            ) : (
              ` ${t('privacy.changesContactFallback')} `
            )}
            {t('privacy.changesContactMid')}
            <Link
              to="/terms"
              className="rounded-sm text-accent-600 underline-offset-3 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-border-focus-ring"
            >
              {t('privacy.termsLabel')}
            </Link>
            {t('privacy.changesContactEnd')}
          </LegalP>
        </>
      ),
    },
  ]

  return (
    <LegalPage
      siteName={site.siteName}
      logoUrl={site.logoUrl}
      title={t('privacy.title')}
      summary={t('privacy.summary')}
      updatedAt="2026-11-20"
      sections={sections}
      contactEmail={site.contactEmail}
      other={{ to: '/terms', label: t('privacy.termsLabel') }}
    />
  )
}

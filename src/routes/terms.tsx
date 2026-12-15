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

export const Route = createFileRoute('/terms')({
  head: pageHead('marketing:terms.title'),
  component: TermsPage,
})

function TermsPage() {
  const { site } = rootApi.useLoaderData()
  const { t } = useTranslation('marketing')
  const ttl = site.tempTtlMinutes
  const list = (key: ArrayTranslationKey<'marketing'>): string[] =>
    t(key, { returnObjects: true }) as unknown as string[]

  const sections: LegalSection[] = [
    {
      id: 'scope',
      title: t('terms.scopeTitle'),
      body: (
        <>
          <LegalP>{t('terms.scopeP1', { site: site.siteName })}</LegalP>
          <LegalP>{t('terms.scopeP2')}</LegalP>
        </>
      ),
    },
    {
      id: 'account',
      title: t('terms.accountTitle'),
      body: (
        <>
          <LegalP>{t('terms.accountP1')}</LegalP>
          <LegalList items={list('terms.accountList')} />
        </>
      ),
    },
    {
      id: 'mailbox',
      title: t('terms.mailboxTitle'),
      body: (
        <>
          <LegalP>{t('terms.mailboxP1')}</LegalP>
          <LegalP>{t('terms.mailboxP2', { ttl })}</LegalP>
          <LegalList items={list('terms.mailboxList')} />
        </>
      ),
    },
    {
      id: 'sending',
      title: t('terms.sendingTitle'),
      body: (
        <>
          <LegalP>{t('terms.sendingP1')}</LegalP>
          <LegalP>{t('terms.sendingP2')}</LegalP>
        </>
      ),
    },
    {
      id: 'receiving',
      title: t('terms.receivingTitle'),
      body: (
        <>
          <LegalP>{t('terms.receivingP1')}</LegalP>
          <LegalList items={list('terms.receivingList')} />
        </>
      ),
    },
    {
      id: 'prohibited',
      title: t('terms.prohibitedTitle'),
      body: (
        <>
          <LegalP>{t('terms.prohibitedP1')}</LegalP>
          <LegalList items={list('terms.prohibitedList')} />
          <LegalP>{t('terms.prohibitedP2')}</LegalP>
        </>
      ),
    },
    {
      id: 'content',
      title: t('terms.contentTitle'),
      body: (
        <>
          <LegalP>{t('terms.contentP1')}</LegalP>
          <LegalP>{t('terms.contentP2')}</LegalP>
        </>
      ),
    },
    {
      id: 'availability',
      title: t('terms.availabilityTitle'),
      body: (
        <>
          <LegalNotice>{t('terms.availabilityNotice')}</LegalNotice>
          <LegalP>{t('terms.availabilityP1')}</LegalP>
        </>
      ),
    },
    {
      id: 'liability',
      title: t('terms.liabilityTitle'),
      body: (
        <>
          <LegalP>{t('terms.liabilityP1')}</LegalP>
          <LegalP>{t('terms.liabilityP2')}</LegalP>
        </>
      ),
    },
    {
      id: 'changes',
      title: t('terms.changesTitle'),
      body: (
        <>
          <LegalP>{t('terms.changesP1')}</LegalP>
          <LegalP>
            {t('terms.changesContactPrefix')}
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
              ` ${t('terms.changesContactFallback')} `
            )}
            {t('terms.changesContactMid')}
            <Link
              to="/privacy"
              className="rounded-sm text-accent-600 underline-offset-3 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-border-focus-ring"
            >
              {t('terms.privacyLabel')}
            </Link>
            {t('terms.changesContactEnd')}
          </LegalP>
        </>
      ),
    },
  ]

  return (
    <LegalPage
      siteName={site.siteName}
      logoUrl={site.logoUrl}
      title={t('terms.title')}
      summary={t('terms.summary')}
      updatedAt="2026-11-20"
      sections={sections}
      contactEmail={site.contactEmail}
      other={{ to: '/privacy', label: t('terms.privacyLabel') }}
    />
  )
}

import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { RiArrowRightLine, RiGithubLine } from '@remixicon/react'

import { ThemeToggle } from '#/components/application/theme/theme-toggle'
import { LocaleSwitcher } from '#/components/application/i18n/locale-switcher'
import { buttonStyles } from '#/components/base/buttons/button'
import { LinkButton, linkButtonStyles } from '#/components/base/buttons/link-button'
import { cx } from '#/utils/cx'

import {
  AgentExhibit,
  ApiExhibit,
  InboxExhibit,
  ProviderExhibit,
  TelegramExhibit,
  TempExhibit,
} from './landing-exhibits'

interface LandingSite {
  siteName: string
  siteDescription: string
  logoUrl: string | null
  footerText: string | null
  registrationEnabled: boolean
  tempTtlMinutes: number
}

interface LandingPageProps {
  site: LandingSite | null
  signedIn: boolean
}

/** 60 → 一小时，120 → 两小时，30 → 30 分钟：站点把 TTL 改了，文案跟着改。 */
function ttlLabel(minutes: number, t: (...args: never[]) => unknown) {
  const tr = t as unknown as (
    key: string,
    options?: Record<string, unknown>,
  ) => string
  if (minutes === 60) return tr('marketing:landing.ttlHour')
  if (minutes === 120) return tr('marketing:landing.ttlTwoHours')
  if (minutes > 60 && minutes % 60 === 0) {
    return tr('marketing:landing.ttlHours', { count: minutes / 60 })
  }
  return tr('marketing:landing.ttlMinutes', { count: minutes })
}

function Mark() {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 22 22"
      fill="none"
      aria-hidden
      className="shrink-0 text-text-primary"
    >
      <rect
        x="1.7"
        y="4.3"
        width="18.6"
        height="13.4"
        rx="3.4"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path
        d="M2.6 6.6 11 12.1l8.4-5.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

const CTA_CLASS = cx(
  buttonStyles.base,
  buttonStyles.size.medium,
  buttonStyles.variant.primary,
)

const QUIET_LINK_CLASS = cx(
  linkButtonStyles.base,
  linkButtonStyles.size.medium,
  linkButtonStyles.variant.secondary,
)

function PrimaryCta({
  signedIn,
  registrationEnabled,
  children,
}: {
  signedIn: boolean
  registrationEnabled: boolean
  children: ReactNode
}) {
  const label = <span className={buttonStyles.label.medium}>{children}</span>

  if (signedIn) {
    return (
      <Link to="/mail" search={{ folder: 'inbox' }} className={CTA_CLASS}>
        {label}
      </Link>
    )
  }

  if (registrationEnabled) {
    return (
      <Link to="/register" className={CTA_CLASS}>
        {label}
      </Link>
    )
  }

  return (
    <Link to="/login" className={CTA_CLASS}>
      {label}
    </Link>
  )
}

/**
 * 章节头用「窄标题栏 + 宽正文栏」的文档网格：标题像手册里的页边小标题，
 * 说明文字在右侧成段，图版独占整行——邮件界面需要横向空间。
 */
function Section({
  id,
  title,
  copy,
  children,
}: {
  id: string
  title: string
  copy: ReactNode
  children: ReactNode
}) {
  return (
    <section id={id} className="landing-reveal mt-20 scroll-mt-10 md:mt-32">
      <div className="grid gap-3 md:grid-cols-[17rem_minmax(0,1fr)] md:gap-12">
        <h2 className="text-balance text-pretty text-title-2-semibold text-text-primary">
          {title}
        </h2>
        <div className="flex max-w-[34rem] flex-col gap-3.5 text-pretty text-headline-regular leading-relaxed text-text-primary">
          {copy}
        </div>
      </div>
      <div className="mt-8 md:mt-10">{children}</div>
    </section>
  )
}



export function LandingPage({ site, signedIn }: LandingPageProps) {
  const { t } = useTranslation('marketing')
  const siteName = site?.siteName ?? 'asms2'
  const description =
    site?.siteDescription ?? t('landing.heroDesc', { site: siteName, ttl: '' })
  const registrationEnabled = site?.registrationEnabled ?? true
  const ttl = ttlLabel(site?.tempTtlMinutes ?? 60, t)
  const limits = t('landing.limits', {
    returnObjects: true,
  }) as unknown as { title: string; note: string }[]
  const year = new Date().getFullYear()

  return (
    <div className="min-h-dvh bg-background-full text-text-primary">
      <div className="mx-auto flex w-full max-w-4xl flex-col px-6 md:px-10">
        <header className="flex items-center justify-between gap-4 pt-6 md:pt-8">
          <Link
            to="/"
            aria-label={siteName}
            className="flex items-center gap-2.5 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
          >
            {site?.logoUrl ? (
              <img
                src={site.logoUrl}
                alt=""
                className="size-5.5 shrink-0 object-contain"
              />
            ) : (
              <Mark />
            )}
            <span className="text-title-3-semibold tracking-[-0.01em] text-text-primary">
              {siteName}
            </span>
          </Link>

          <div className="flex items-center gap-2">
            <LocaleSwitcher />
            <ThemeToggle appearance="segmented" size="small" />
            <Link
              to={signedIn ? '/mail' : '/login'}
              search={signedIn ? { folder: 'inbox' } : undefined}
              className={QUIET_LINK_CLASS}
            >
              {signedIn ? t('landing.enterMail') : t('landing.signIn')}
            </Link>
          </div>
        </header>

        <main className="flex flex-col">
          <section className="pt-16 md:pt-24" aria-labelledby="landing-title">
            <h1
              id="landing-title"
              className="landing-enter text-display-3-medium tracking-[-0.02em] text-text-primary md:text-display-2-medium"
              style={{ animationDelay: '40ms' }}
            >
              <span className="block">{t('landing.heroLine1')}</span>
              <span className="block">{t('landing.heroLine2')}</span>
              <span className="block">{t('landing.heroLine3')}</span>
            </h1>

            <p
              className="landing-enter mt-6 max-w-[34rem] text-balance text-title-3-regular leading-relaxed text-text-primary"
              style={{ animationDelay: '120ms' }}
            >
              {t('landing.heroDesc', { site: siteName, ttl })}
            </p>

            <div
              className="landing-enter mt-8 flex flex-wrap items-center gap-x-6 gap-y-3"
              style={{ animationDelay: '200ms' }}
            >
              <PrimaryCta
                signedIn={signedIn}
                registrationEnabled={registrationEnabled}
              >
                {signedIn
                  ? t('landing.enterMail')
                  : registrationEnabled
                    ? t('landing.register')
                    : t('landing.signIn')}
              </PrimaryCta>
              {signedIn ? (
                <Link to="/settings/profile" className={QUIET_LINK_CLASS}>
                  {t('landing.settings')}
                  <RiArrowRightLine className="size-5 shrink-0" aria-hidden />
                </Link>
              ) : registrationEnabled ? (
                <Link to="/login" className={QUIET_LINK_CLASS}>
                  {t('landing.haveAccount')}
                  <RiArrowRightLine className="size-5 shrink-0" aria-hidden />
                </Link>
              ) : null}
            </div>

            <p
              className="landing-enter mt-6 text-caption-1-regular text-text-secondary"
              style={{ animationDelay: '260ms' }}
            >
              {t('landing.heroCaption', { ttl })}
            </p>
          </section>

          <div
            className="landing-enter mt-12 md:mt-14"
            style={{ animationDelay: '320ms' }}
          >
            <InboxExhibit />
          </div>

          <Section
            id="agent"
            title={t('landing.agentTitle')}
            copy={
              <>
                <p>{t('landing.agentP1')}</p>
                <p>{t('landing.agentP2')}</p>
              </>
            }
          >
            <AgentExhibit />
          </Section>

          <Section
            id="temp"
            title={t('landing.tempTitle', { ttl })}
            copy={
              <>
                <p>{t('landing.tempP1', { ttl })}</p>
                <p>{t('landing.tempP2')}</p>
              </>
            }
          >
            <TempExhibit ttlLabel={ttl} />
          </Section>

          <Section
            id="telegram"
            title={t('landing.telegramTitle')}
            copy={
              <>
                <p>{t('landing.telegramP1')}</p>
                <p>{t('landing.telegramP2')}</p>
              </>
            }
          >
            <TelegramExhibit />
          </Section>

          <Section
            id="providers"
            title={t('landing.providersTitle')}
            copy={
              <>
                <p>{t('landing.providersP1')}</p>
                <p>{t('landing.providersP2')}</p>
              </>
            }
          >
            <ProviderExhibit />
          </Section>

          <Section
            id="api"
            title={t('landing.apiTitle')}
            copy={
              <>
                <p>{t('landing.apiP1')}</p>
                <p>{t('landing.apiP2')}</p>
              </>
            }
          >
            <ApiExhibit />
          </Section>

          <Section
            id="limits"
            title={t('landing.limitsTitle')}
            copy={<p>{t('landing.limitsCopy')}</p>}
          >
            <dl className="grid gap-px overflow-hidden rounded-2xl border border-separator-border bg-separator-border sm:grid-cols-2">
              {limits.map((item) => (
                <div key={item.title} className="bg-background-full p-5">
                  <dt className="text-body-medium text-text-primary">
                    {item.title}
                  </dt>
                  <dd className="mt-1.5 text-body-2-regular text-text-secondary">
                    {item.note}
                  </dd>
                </div>
              ))}
            </dl>
          </Section>

          <section
            className="landing-reveal mt-20 border-t border-separator-border pt-10 md:mt-32"
            aria-labelledby="closing-title"
          >
            <h2
              id="closing-title"
              className="text-title-1-medium tracking-[-0.01em] text-text-primary md:text-display-4-medium"
            >
              {t('landing.closingTitle')}
            </h2>
            <p className="mt-3 max-w-[34rem] text-balance text-headline-regular leading-relaxed text-text-secondary">
              {t('landing.closingP1')}
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3">
              <PrimaryCta
                signedIn={signedIn}
                registrationEnabled={registrationEnabled}
              >
                {signedIn
                  ? t('landing.enterMail')
                  : registrationEnabled
                    ? t('landing.register')
                    : t('landing.signIn')}
              </PrimaryCta>
            </div>
          </section>

          <footer className="mt-20 border-t border-separator-border py-8 md:mt-28">
            <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 text-caption-1-regular text-text-secondary">
              <p>
                © {year} {siteName}
              </p>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                <Link
                  to="/terms"
                  className="rounded-sm outline-none hover:text-text-primary hover:underline hover:underline-offset-3 focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                >
                  {t('landing.terms')}
                </Link>
                <Link
                  to="/privacy"
                  className="rounded-sm outline-none hover:text-text-primary hover:underline hover:underline-offset-3 focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                >
                  {t('landing.privacy')}
                </Link>
                <p>{site?.footerText ?? description}</p>
                <LinkButton
                  href="https://github.com/uvexz/asms2"
                  target="_blank"
                  rel="noreferrer noopener"
                  aria-label={t('landing.githubAria')}
                  variant="secondary"
                  size="xs"
                  leadingIcon={RiGithubLine}
                  className="text-caption-1-regular"
                >
                  ASMS2
                </LinkButton>
              </div>
            </div>
          </footer>
        </main>
      </div>
    </div>
  )
}

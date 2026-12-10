import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { RiArrowRightLine, RiGithubLine } from '@remixicon/react'

import { ThemeToggle } from '#/components/application/theme/theme-toggle'
import { buttonStyles } from '#/components/base/buttons/button'
import { LinkButton, linkButtonStyles } from '#/components/base/buttons/link-button'
import { cx } from '#/utils/cx'

import {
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
  tempPrefixMin: number
}

interface LandingPageProps {
  site: LandingSite | null
  signedIn: boolean
}

/** 60 → 一小时，120 → 两小时，30 → 30 分钟：站点把 TTL 改了，文案跟着改。 */
function ttlLabel(minutes: number) {
  if (minutes === 60) return '一小时'
  if (minutes === 120) return '两小时'
  if (minutes > 60 && minutes % 60 === 0) return `${minutes / 60} 小时`
  return `${minutes} 分钟`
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

function Mono({ children }: { children: ReactNode }) {
  return (
    <span dir="ltr" className="font-mono text-body-2-medium text-text-primary">
      {children}
    </span>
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

const LIMITS = [
  {
    title: '仅支持网页端与 API',
    note: '暂不提供 SMTP / IMAP 服务，无法接入 Outlook、Apple Mail 等第三方邮件客户端。',
  },
  {
    title: '不向发件方退信',
    note: '发往不存在或已过期地址的邮件会被自动丢弃（仅留存排查记录），不会向发件方发送退信通知。',
  },
  {
    title: '附件默认只存元数据',
    note: '收件时可查看附件文件名与大小；管理员配置 S3 兼容存储后，入站附件可在阅读页下载。',
  },
  {
    title: '搜索支持主题、发件人与正文',
    note: '主题和发件人走模糊匹配；关键词达到 3 个字符时并入正文全文检索。',
  },
  {
    title: '会话自动归并',
    note: '同一会话的往来邮件按 Message-ID 归并，列表按会话折叠，阅读页可展开整段会话。',
  },
  {
    title: '管理后台不提供读信功能',
    note: '出于隐私保护，站点管理员在管理后台无法查看用户的邮件正文内容。',
  },
]

export function LandingPage({ site, signedIn }: LandingPageProps) {
  const siteName = site?.siteName ?? 'asms2'
  const description = site?.siteDescription ?? '简洁轻量的网页邮箱与临时邮箱服务'
  const registrationEnabled = site?.registrationEnabled ?? true
  const ttl = ttlLabel(site?.tempTtlMinutes ?? 60)
  const tempPrefixMin = site?.tempPrefixMin ?? 8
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
            <ThemeToggle appearance="segmented" size="small" />
            <Link
              to={signedIn ? '/mail' : '/login'}
              search={signedIn ? { folder: 'inbox' } : undefined}
              className={QUIET_LINK_CLASS}
            >
              {signedIn ? '进入邮箱' : '登录'}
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
              <span className="block">在网页里收发邮件，</span>
              <span className="block">随时开一个临时邮箱。</span>
            </h1>

            <p
              className="landing-enter mt-6 max-w-[34rem] text-balance text-title-3-regular leading-relaxed text-text-primary"
              style={{ animationDelay: '120ms' }}
            >
              {`打开 ${siteName} 即可在网页端完成收发，无需安装客户端。适合日常通信，也适合临时注册或接收验证码：长期邮箱按账号配额创建；临时邮箱不占用长期名额，创建后 ${ttl} 内收到任意一封邮件就会为你保留，未收到来信则到期自动失效。`}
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
                  ? '进入邮箱'
                  : registrationEnabled
                    ? '注册账号'
                    : '登录'}
              </PrimaryCta>
              {signedIn ? (
                <Link to="/settings/profile" className={QUIET_LINK_CLASS}>
                  个人设置
                  <RiArrowRightLine className="size-5 shrink-0" aria-hidden />
                </Link>
              ) : registrationEnabled ? (
                <Link to="/login" className={QUIET_LINK_CLASS}>
                  已有账号，去登录
                  <RiArrowRightLine className="size-5 shrink-0" aria-hidden />
                </Link>
              ) : null}
            </div>

            <p
              className="landing-enter mt-6 text-caption-1-regular text-text-secondary"
              style={{ animationDelay: '260ms' }}
            >
              {`纯网页端收发 · 临时邮箱 ${ttl} 考察期 · 前缀至少 ${tempPrefixMin} 位 · 无需配置客户端`}
            </p>
          </section>

          <div
            className="landing-enter mt-12 md:mt-14"
            style={{ animationDelay: '320ms' }}
          >
            <InboxExhibit />
          </div>

          <Section
            id="temp"
            title={`${ttl} 内收到来信，自动为你保留。`}
            copy={
              <>
                <p>
                  注册网站或接收一次性验证码时，可以随手建一个临时邮箱。创建后的{' '}
                  {ttl}{' '}
                  内，只要收到任意一封邮件，该地址就会自动转为长期保留，方便你日后重新登录或再次验证。
                </p>
                <p>
                  如果有效期内一直没有收到任何邮件，地址会自动失效清理，且冷却期内不会分配给他人，保护你的隐私。
                </p>
              </>
            }
          >
            <TempExhibit ttlLabel={ttl} />
          </Section>

          <Section
            id="telegram"
            title="验证码不用手抄。"
            copy={
              <>
                <p>
                  绑定 Telegram
                  后，新邮件会实时推送到你的私聊窗口，展示发件人、主题与正文摘要，并自动提取加粗展示验证码，方便直接复制。
                </p>
                <p>
                  在对话里发送 <Mono>/new</Mono> 即可随时创建临时邮箱，发送{' '}
                  <Mono>/list</Mono>{' '}
                  即可浏览收件箱，无需打开网页。所有通知与操作仅限本人私聊，不会在群聊中触发，保护邮件隐私。
                </p>
              </>
            }
          >
            <TelegramExhibit />
          </Section>

          <Section
            id="providers"
            title="自由切换邮件服务商，使用体验始终一致。"
            copy={
              <>
                <p>
                  可接入 Resend、AhaSend、UnitPost
                  等邮件服务商完成收发。即便后续更换底层服务商，原有邮箱地址和历史邮件也会完整保留，无需重新适应。
                </p>
                <p>
                  管理员还能按域名灵活设置是否允许新建长期或临时邮箱、是否开放发件；调整新建权限不影响已存在的邮箱。
                </p>
              </>
            }
          >
            <ProviderExhibit />
          </Section>

          <Section
            id="api"
            title="开放 API 接口，接入自动化流程。"
            copy={
              <>
                <p>
                  在个人设置页生成 API Key
                  后，即可通过接口创建邮箱、发送邮件与读取收件箱，适合自动化测试或系统通知集成（默认每分钟
                  120 次请求限制）。为保障安全，密钥仅在创建时完整显示一次。
                </p>
                <p>
                  接口返回格式、错误码与参数规范均保持统一，方便脚本稳定调用与排查。
                </p>
              </>
            }
          >
            <ApiExhibit />
          </Section>

          <Section
            id="limits"
            title="使用前须知"
            copy={<p>为了保持轻量与安全，以下能力采用特定设计或暂不提供：</p>}
          >
            <dl className="grid gap-px overflow-hidden rounded-2xl border border-separator-border bg-separator-border sm:grid-cols-2">
              {LIMITS.map((item) => (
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
              现在就开始收发邮件
            </h2>
            <p className="mt-3 max-w-[34rem] text-balance text-headline-regular leading-relaxed text-text-secondary">
              注册账号后即可立即创建临时或长期邮箱；
              <br className="hidden md:inline" />
              如需在脚本中调用接口，可在登录后前往「个人设置」生成 API Key。
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3">
              <PrimaryCta
                signedIn={signedIn}
                registrationEnabled={registrationEnabled}
              >
                {signedIn
                  ? '进入邮箱'
                  : registrationEnabled
                    ? '注册账号'
                    : '登录'}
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
                  服务条款
                </Link>
                <Link
                  to="/privacy"
                  className="rounded-sm outline-none hover:text-text-primary hover:underline hover:underline-offset-3 focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                >
                  隐私政策
                </Link>
                <p>{site?.footerText ?? description}</p>
                <LinkButton
                  href="https://github.com/uvexz/asms2"
                  target="_blank"
                  rel="noreferrer noopener"
                  aria-label="ASMS2 源码仓库（GitHub，新窗口打开）"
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

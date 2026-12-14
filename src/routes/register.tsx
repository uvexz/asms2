import { useState } from 'react'
import {
  Link,
  createFileRoute,
  getRouteApi,
  useNavigate,
  useRouter,
} from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { AuthCard } from '#/components/application/auth/auth-card'
import { AuthMediaCarousel } from '#/components/application/auth/auth-media-carousel'
import { AUTH_MEDIA_SLIDES } from '#/components/application/auth/auth-art'
import { LoginMethodButtons } from '#/components/application/auth/method-buttons'
import type { LoginSocialMethod } from '#/components/application/auth/method-buttons'
import { Input } from '#/components/base/input/input'
import { Select, SelectItem } from '#/components/base/select/select'
import { toast } from '#/components/base/toast/toast'
import { TemplateCopyProvider } from '#/components/foundations/template-copy/template-copy'
import { ThemeCorner } from '#/components/application/theme/theme-corner'
import { authClient } from '#/lib/auth-client'
import { usePowHeaders } from '#/lib/pow-client'
import { PowHint } from '#/components/application/auth/pow-status'
import { clearUserCaches, loginConfigQuery } from '#/lib/api'
import {
  composeEmailAddress,
  emailPrefixError,
  formatEmailDomains,
  isEmailDomainAllowed,
  normalizeEmailPrefix,
} from '#/lib/email-domain'

import { pageHead } from '#/lib/page-title'
import { useAuthTemplateTranslator } from '#/i18n/auth-template'

const rootApi = getRouteApi('__root__')

export const Route = createFileRoute('/register')({
  head: pageHead('auth:register.title'),
  loader: ({ context }) => context.queryClient.query(loginConfigQuery),
  component: RegisterPage,
})

function RegisterPage() {
  const navigate = useNavigate()
  const router = useRouter()
  const queryClient = useQueryClient()
  const { site } = rootApi.useLoaderData()
  const auth = Route.useLoaderData()
  const [loading, setLoading] = useState(false)
  const [socialBusy, setSocialBusy] = useState<string | null>(null)
  // 白名单模式下邮箱由「前缀 + 下拉后缀」拼成，后缀只可能来自管理员配置
  const [emailPrefix, setEmailPrefix] = useState('')
  const [emailDomain, setEmailDomain] = useState(
    auth.emailPassword.domainWhitelist.domains[0] ?? '',
  )
  const pow = usePowHeaders()
  const { t } = useTranslation(['auth', 'common'])
  const authCopy = useAuthTemplateTranslator()

  const emailEnabled = auth.emailPassword.enabled
  const verificationRequired = auth.emailPassword.verificationRequired
  const whitelist = auth.emailPassword.domainWhitelist
  // 开启但没有域名时服务端会拒绝所有注册，页面上也要说清楚
  const whitelistBlocksAll = whitelist.enabled && whitelist.domains.length === 0
  const whitelistActive = whitelist.enabled && whitelist.domains.length > 0
  // 配置可能在页面打开后被改（删掉了选中项），回落到第一个可用后缀
  const selectedDomain = whitelist.domains.includes(emailDomain)
    ? emailDomain
    : (whitelist.domains[0] ?? '')
  const social: LoginSocialMethod[] = auth.social

  if (!site.registrationEnabled) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background-full px-4">
        <div className="max-w-sm rounded-3xl border border-border-button-default bg-background-primary-default p-8 text-center">
          <h1 className="text-title-3-semibold text-text-primary">
            {t('register.closedTitle')}
          </h1>
          <p className="mt-2 text-body-regular text-text-secondary">
            {t('register.closedDescription')}
          </p>
        </div>
      </div>
    )
  }

  async function handleSubmit(data: FormData) {
    if (loading) return
    const password = String(data.get('password') ?? '')
    const confirmPassword = String(data.get('confirmPassword') ?? '')

    let email = String(data.get('email') ?? '')
    if (whitelistActive) {
      const prefix = String(data.get('emailPrefix') ?? '')
      const prefixIssue = emailPrefixError(prefix)
      if (prefixIssue) {
        toast.error(
          prefix.trim()
            ? t('register.prefixInvalid')
            : t('register.prefixRequired'),
        )
        return
      }
      const composed = composeEmailAddress(prefix, selectedDomain)
      if (!composed) {
        toast.error(t('register.selectSuffix'))
        return
      }
      email = composed
    }

    const name = String(data.get('name') ?? '') || email.split('@')[0]
    // 服务端才是最终判定；这里提前拦一次，省掉一次注定失败的请求
    if (whitelist.enabled && !isEmailDomainAllowed(email, whitelist.domains)) {
      toast.error(
        t('register.domainNotAllowed', {
          domains: formatEmailDomains(whitelist.domains),
        }),
      )
      return
    }
    if (password.length < 8) {
      toast.error(t('register.passwordTooShort'))
      return
    }
    if (password !== confirmPassword) {
      toast.error(t('register.passwordMismatch'))
      return
    }

    setLoading(true)
    try {
      const { data: result, error } = await authClient.signUp.email({
        email,
        password,
        name,
        callbackURL: '/mail',
        fetchOptions: { headers: await pow.getHeaders() },
      })
      if (error) {
        toast.error(t('register.signUpFailed'))
        return
      }
      clearUserCaches(queryClient)
      await router.invalidate()
      if (verificationRequired && !result.user.emailVerified) {
        await navigate({ to: '/verify-email' })
        return
      }
      await navigate({ to: '/mail', search: { folder: 'inbox' } })
    } catch {
      toast.error(t('register.networkFailed'))
    } finally {
      setLoading(false)
    }
  }

  async function handleProvider(provider: string) {
    if (socialBusy) return
    setSocialBusy(provider)
    try {
      const { error } = await authClient.signIn.social({
        provider,
        callbackURL: '/mail',
      })
      if (error) toast.error(t('register.socialFailed'))
    } catch {
      toast.error(t('register.socialNetworkFailed'))
    } finally {
      setSocialBusy(null)
    }
  }

  async function handlePasskey() {
    // Passkey 只能绑定已有账号，注册页不提供（用户可先注册再到设置里绑定）
    toast.info(t('register.passkeyUnsupported'))
  }

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-background-full px-4 py-10">
      <ThemeCorner />
      <TemplateCopyProvider translate={authCopy}>
        <AuthCard
          mode="signup"
          title={t('register.join', { site: site.siteName })}
          // 只留会改变操作方式的说明（白名单、注册关闭）；“注册后即可收发邮件”
          // 这类自述和登录页删掉的那行重复，标题已经说完，不再占一行。
          description={
            whitelistBlocksAll
              ? t('register.whitelistBlocksAll')
              : whitelistActive
                ? t('register.whitelistActive')
                : null
          }
          providers={[]}
          showEmailForm={emailEnabled && !whitelistBlocksAll}
          media={<AuthMediaCarousel slides={AUTH_MEDIA_SLIDES} />}
          emailField={
            whitelistActive ? (
              <EmailPrefixField
                prefix={emailPrefix}
                onPrefixChange={setEmailPrefix}
                domain={selectedDomain}
                domains={whitelist.domains}
                onDomainChange={setEmailDomain}
              />
            ) : undefined
          }
          methodsSlot={
            // 只有存在第三方方式时才摆分隔线；注册页没有 Passkey，社交登录
            // 又没配置时这里不该留下一条“或使用以下方式”的空标题。
            social.length > 0 ? (
              <LoginMethodButtons
                social={social}
                passkeyEnabled={false}
                action={t('common:actions.continue')}
                onSocial={(provider) => void handleProvider(provider)}
                onPasskey={handlePasskey}
              />
            ) : emailEnabled ? undefined : (
              <p className="rounded-xl border border-dashed border-border-button-default p-4 text-center text-caption-1-regular text-text-tertiary">
                {t('register.noMethods')}
              </p>
            )
          }
          onSubmit={handleSubmit}
          switchHref="/login"
          centered
          confirmPassword
          className="w-full max-w-[880px]"
          footnote={
            <>
              {t('register.termsPrefix')}{' '}
              <Link
                to="/terms"
                className="rounded-sm text-text-secondary underline underline-offset-3 outline-none hover:text-text-primary focus-visible:ring-2 focus-visible:ring-border-focus-ring"
              >
                {t('register.terms')}
              </Link>{' '}
              {t('register.termsAnd')}{' '}
              <Link
                to="/privacy"
                className="rounded-sm text-text-secondary underline underline-offset-3 outline-none hover:text-text-primary focus-visible:ring-2 focus-visible:ring-border-focus-ring"
              >
                {t('register.privacy')}
              </Link>
            </>
          }
        />
      </TemplateCopyProvider>
      {emailEnabled ? (
        <PowHint status={pow.status} onRetry={pow.retry} />
      ) : null}
      {socialBusy ? (
        <p className="text-caption-1-regular text-text-tertiary">
          {t('register.redirecting')}
        </p>
      ) : null}
      {loading ? (
        <p className="text-caption-1-regular text-text-tertiary">
          {t('register.creating')}
        </p>
      ) : null}
    </div>
  )
}

/**
 * 白名单模式下的邮箱字段：用户只填前缀，后缀从管理员给定的列表里选。
 *
 * 后缀不接受手输，因此请求里出现的域名必然是白名单内的那一个；
 * 服务端钩子仍会独立校验，这条路径只是让用户少走一次注定失败的提交。
 */
function EmailPrefixField({
  prefix,
  onPrefixChange,
  domain,
  domains,
  onDomainChange,
}: {
  prefix: string
  onPrefixChange: (value: string) => void
  domain: string
  domains: string[]
  onDomainChange: (domain: string) => void
}) {
  const { t } = useTranslation('auth')
  // 归一后的前缀用于演示完整地址；还不合法时按原样显示，避免输入看起来被吞掉
  const localPart = normalizeEmailPrefix(prefix) ?? prefix.trim()
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-start gap-2">
        <Input
          name="emailPrefix"
          label={t('register.emailPrefix')}
          placeholder="your-name"
          value={prefix}
          onChange={onPrefixChange}
          autoComplete="username"
          inputDir="ltr"
          isRequired
          className="min-w-0 flex-1"
        />
        <Select
          label={t('register.emailSuffix')}
          selectedKey={domain}
          onSelectionChange={(key) => onDomainChange(String(key))}
          className="max-w-[58%] shrink-0"
        >
          {domains.map((item) => (
            <SelectItem key={item} id={item} textValue={`@${item}`}>
              <span dir="ltr">@{item}</span>
            </SelectItem>
          ))}
        </Select>
      </div>
      <p className="text-caption-1-regular text-text-tertiary">
        {t('register.willRegisterAs')}{' '}
        <span dir="ltr" className="text-text-secondary">
          {localPart || 'your-name'}@{domain}
        </span>
      </p>
    </div>
  )
}

import { useEffect, useState } from 'react'
import {
  createFileRoute,
  getRouteApi,
  useNavigate,
  useRouter,
} from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'

import { AuthCard } from '#/components/application/auth/auth-card'
import { AuthMediaCarousel } from '#/components/application/auth/auth-media-carousel'
import { AUTH_MEDIA_SLIDES } from '#/components/application/auth/auth-art'
import { LoginMethodButtons } from '#/components/application/auth/method-buttons'
import type { LoginSocialMethod } from '#/components/application/auth/method-buttons'
import { toast } from '#/components/base/toast/toast'
import { TemplateCopyProvider } from '#/components/foundations/template-copy/template-copy'
import { ThemeCorner } from '#/components/application/theme/theme-corner'
import { authClient } from '#/lib/auth-client'
import { usePowHeaders } from '#/lib/pow-client'
import { PowHint } from '#/components/application/auth/pow-status'
import { clearUserCaches, loginConfigQuery } from '#/lib/api'
import { pageHead } from '#/lib/page-title'

export const DICT: Record<string, string> = {
  'Full name': '昵称',
  'Ada Lovelace': '你的昵称',
  Email: '邮箱',
  'you@company.com': 'you@example.com',
  'We use this to contact you, and never share it.':
    '用于登录账号与接收找回密码邮件',
  Password: '密码',
  'Confirm password': '确认密码',
  'Remember me': '记住我',
  'Forgot password?': '忘记密码？',
  'At least 8 characters': '至少 8 位字符',
  'Repeat your password': '再次输入密码',
  'Enter your password': '输入登录密码',
  or: '或',
  'or continue with': '或使用以下方式登录',
  'Sign in': '登录',
  'Create account': '注册账号',
  'New here?': '还没有账号？',
  'Create an account': '立即注册',
  'Already have an account?': '已有账号？',
  'Verification code': '验证码',
  'Continue with Google': '使用 Google 继续',
  'Continue with GitHub': '使用 GitHub 继续',
  'Continue with Apple': '使用 Apple 继续',
}

export const translateAuth = (text: string) => DICT[text] ?? text

const rootApi = getRouteApi('__root__')

export const Route = createFileRoute('/login')({
  head: pageHead('登录'),
  loader: ({ context }) => context.queryClient.query(loginConfigQuery),
  component: LoginPage,
})

function isConditionalUiSupported() {
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof window.PublicKeyCredential.isConditionalMediationAvailable ===
      'function'
  )
}

function LoginPage() {
  const navigate = useNavigate()
  const { site } = rootApi.useLoaderData()
  const auth = Route.useLoaderData()
  const queryClient = useQueryClient()
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [passkeyBusy, setPasskeyBusy] = useState(false)
  const [socialBusy, setSocialBusy] = useState<string | null>(null)
  const pow = usePowHeaders()

  const social: LoginSocialMethod[] = auth.social
  const emailEnabled = auth.emailPassword.enabled
  const verificationRequired = auth.emailPassword.verificationRequired
  const passkeyEnabled = auth.passkey.enabled

  async function goAfterLogin(emailVerified: boolean) {
    // 清掉上一个会话残留的查询缓存，再让路由重新取 session
    clearUserCaches(queryClient)
    await router.invalidate()
    if (verificationRequired && !emailVerified) {
      await navigate({ to: '/verify-email' })
      return
    }
    await navigate({ to: '/mail', search: { folder: 'inbox' } })
  }

  async function handleSubmit(data: FormData) {
    if (loading) return
    const email = String(data.get('email') ?? '')
    const password = String(data.get('password') ?? '')
    setLoading(true)
    try {
      const { data: result, error } = await authClient.signIn.email({
        email,
        password,
        callbackURL: '/mail',
        fetchOptions: { headers: await pow.getHeaders() },
      })
      if (error) {
        toast.error(error.message ?? '登录失败，请检查邮箱与密码')
        return
      }
      await goAfterLogin(Boolean(result.user.emailVerified))
    } catch {
      toast.error('登录失败，请检查网络后重试')
    } finally {
      setLoading(false)
    }
  }

  async function handleProvider(provider: string) {
    if (socialBusy) return
    setSocialBusy(provider)
    try {
      // genericOAuth 复用标准 signIn.social，provider 即各 OIDC 的自定义 providerId
      const { error } = await authClient.signIn.social({
        provider,
        callbackURL: '/mail',
      })
      if (error) toast.error(error.message ?? '发起登录失败，请稍后重试')
    } catch {
      toast.error('发起登录失败，请检查网络后重试')
    } finally {
      setSocialBusy(null)
    }
  }

  async function handlePasskey() {
    if (passkeyBusy) return
    setPasskeyBusy(true)
    try {
      const result = await authClient.signIn.passkey()
      if (result.error) {
        toast.error(result.error.message ?? 'Passkey 登录失败')
        return
      }
      // Passkey 是纯客户端登录，必须显式刷新 session 并清缓存
      await goAfterLogin(Boolean(result.data.user.emailVerified))
    } catch {
      toast.error('Passkey 登录失败，请检查网络后重试')
    } finally {
      setPasskeyBusy(false)
    }
  }

  // Conditional UI：浏览器在邮箱输入框上自动提示已保存的通行密钥
  useEffect(() => {
    if (!passkeyEnabled || !isConditionalUiSupported()) return
    let cancelled = false
    void window.PublicKeyCredential.isConditionalMediationAvailable().then(
      (available) => {
        if (!available || cancelled) return
        void authClient.signIn.passkey({
          autoFill: true,
          fetchOptions: {
            onSuccess: () => {
              clearUserCaches(queryClient)
              void router
                .invalidate()
                .then(() =>
                  navigate({ to: '/mail', search: { folder: 'inbox' } }),
                )
            },
          },
        })
      },
    )
    return () => {
      cancelled = true
    }
  }, [passkeyEnabled, navigate, queryClient, router])

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-background-full px-4 py-10">
      <ThemeCorner />
      <TemplateCopyProvider translate={translateAuth}>
        <AuthCard
          mode="signin"
          title={site.siteName ? `登录 ${site.siteName}` : '登录'}
          // 标题已经说清楚这是登录页，不再补一行“用邮箱和密码登录…”的自述。
          description={null}
          providers={[]}
          showEmailForm={emailEnabled}
          passkeyAutofill={passkeyEnabled}
          media={<AuthMediaCarousel slides={AUTH_MEDIA_SLIDES} />}
          methodsSlot={
            // 有第三方或 Passkey 才摆分隔线；只开邮箱密码时，“或使用以下方式”
            // 下面会是一条空标题。全关时才换成这句提示。
            social.length > 0 || passkeyEnabled ? (
              <LoginMethodButtons
                social={social}
                passkeyEnabled={passkeyEnabled}
                onSocial={(provider) => void handleProvider(provider)}
                onPasskey={() => void handlePasskey()}
              />
            ) : emailEnabled ? undefined : (
              <p className="rounded-xl border border-dashed border-border-button-default p-4 text-center text-caption-1-regular text-text-tertiary">
                当前暂未开放任何登录方式，请联系站点管理员处理。
              </p>
            )
          }
          onSubmit={handleSubmit}
          switchHref="/register"
          forgotHref="/forgot-password"
          centered
          className="w-full max-w-[880px]"
        />
      </TemplateCopyProvider>
      {emailEnabled ? (
        <PowHint status={pow.status} onRetry={pow.retry} />
      ) : null}
      {loading ? (
        <p className="text-caption-1-regular text-text-tertiary">正在登录…</p>
      ) : null}
      {passkeyBusy || socialBusy ? (
        <p className="text-caption-1-regular text-text-tertiary">
          {socialBusy
            ? '正在跳转登录…'
            : '请在设备弹窗中完成通行密钥（Passkey）验证…'}
        </p>
      ) : null}
    </div>
  )
}

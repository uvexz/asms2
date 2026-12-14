import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  createFileRoute,
  redirect,
  useNavigate,
  useRouter,
} from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import {
  RiLogoutBoxLine,
  RiMailCheckLine,
  RiSendPlaneLine,
} from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { toast } from '#/components/base/toast/toast'
import { ThemeCorner } from '#/components/application/theme/theme-corner'
import { authClient } from '#/lib/auth-client'
import { queryKeys } from '#/lib/query-keys'
import { performSignOut } from '#/lib/sign-out'
import { usePowHeaders } from '#/lib/pow-client'
import { PowHint } from '#/components/application/auth/pow-status'
import { pageHead } from '#/lib/page-title'

export const Route = createFileRoute('/verify-email')({
  head: pageHead('auth:verify.title'),
  validateSearch: (search: Record<string, unknown>): { verified?: string } =>
    search.verified === '1' ? { verified: '1' } : {},
  beforeLoad: ({ context }) => {
    if (!context.session) {
      throw redirect({ to: '/login' })
    }
    if (
      context.session.emailVerified ||
      (!context.session.emailVerificationRequired &&
        !context.session.canVerifyEmail)
    ) {
      throw redirect({ to: '/mail', search: { folder: 'inbox' } })
    }
  },
  component: VerifyEmailPage,
})

function VerifyEmailPage() {
  const navigate = useNavigate()
  const router = useRouter()
  const queryClient = useQueryClient()
  const { session } = Route.useRouteContext()
  const { verified } = Route.useSearch()
  const [sending, setSending] = useState(false)
  const [cooldown, setCooldown] = useState(0)
  const pow = usePowHeaders()
  const { t } = useTranslation('auth')

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = setTimeout(() => setCooldown((value) => value - 1), 1000)
    return () => clearTimeout(timer)
  }, [cooldown])

  // 点完邮件里的链接回来时，刷新会话缓存再跳走，避免路由守卫命中旧的 sessionQuery
  useEffect(() => {
    if (verified !== '1') return
    void (async () => {
      const result = await authClient.getSession({
        query: { disableCookieCache: true },
      })
      if (result.data?.user.emailVerified) {
        await queryClient.invalidateQueries({ queryKey: queryKeys.session })
        await router.invalidate()
        await navigate({ to: '/mail', search: { folder: 'inbox' } })
      }
    })()
  }, [verified, navigate, queryClient, router])

  async function resend() {
    setSending(true)
    try {
      const { error } = await authClient.sendVerificationEmail({
        email: session?.email ?? '',
        callbackURL: '/verify-email?verified=1',
        fetchOptions: { headers: await pow.getHeaders() },
      })
      if (error) {
        toast.error(t('verify.sendFailed'))
        return
      }
      toast.success(t('verify.resendSuccess'))
      setCooldown(60)
    } catch {
      toast.error(t('verify.networkFailed'))
    } finally {
      setSending(false)
    }
  }

  async function signOut() {
    await performSignOut({ queryClient, router, navigate })
  }

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-background-full px-4 py-10">
      <ThemeCorner />
      <div className="w-full max-w-[460px] rounded-3xl border border-border-button-default bg-background-primary-default p-6 shadow-xs sm:p-8">
        <RiMailCheckLine
          className="size-8 text-foreground-icon-primary"
          aria-hidden
        />
        <h1 className="mt-4 text-title-2-medium text-text-primary">
          {t('verify.title')}
        </h1>
        <p className="mt-2 text-body-regular text-text-secondary">
          {t('verify.sentTo', { email: session?.email ?? '' })}
        </p>
        <p className="mt-2 text-caption-1-regular text-text-tertiary">
          {t('verify.resendHint')}
        </p>

        <div className="mt-6 flex flex-col gap-2">
          <Button
            className="w-full justify-center"
            leadingIcon={RiSendPlaneLine}
            onClick={() => void resend()}
            disabled={sending || cooldown > 0}
          >
            {sending
              ? t('verify.sending')
              : cooldown > 0
                ? t('verify.resendIn', { seconds: cooldown })
                : t('verify.resend')}
          </Button>
          <PowHint status={pow.status} onRetry={pow.retry} />
          <Button
            variant="ghost"
            className="w-full justify-center"
            leadingIcon={RiLogoutBoxLine}
            onClick={() => void signOut()}
          >
            {t('verify.signOut')}
          </Button>
        </div>
      </div>
    </div>
  )
}

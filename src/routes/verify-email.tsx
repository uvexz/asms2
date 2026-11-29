import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  createFileRoute,
  redirect,
  useNavigate,
  useRouter,
} from '@tanstack/react-router'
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
import { PowStatusLine } from '#/components/application/auth/pow-status'

export const Route = createFileRoute('/verify-email')({
  head: () => ({ meta: [{ title: '验证邮箱' }] }),
  validateSearch: (search: Record<string, unknown>): { verified?: string } =>
    search.verified === '1' ? { verified: '1' } : {},
  beforeLoad: ({ context }) => {
    if (!context.session) {
      throw redirect({ to: '/login' })
    }
    if (
      !context.session.emailVerificationRequired ||
      context.session.emailVerified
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
        toast.error(error.message ?? '发送失败，请稍后再试')
        return
      }
      toast.success('验证邮件已发送，请检查收件箱')
      setCooldown(60)
    } catch {
      toast.error('发送失败，请检查网络后重试')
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
          验证你的邮箱
        </h1>
        <p className="mt-2 text-body-regular text-text-secondary">
          我们已向{' '}
          <span className="text-body-medium text-text-primary">
            {session?.email}
          </span>{' '}
          发送了一封验证邮件，请点击邮件中的链接完成验证，之后即可进入邮箱收发邮件。
        </p>
        <p className="mt-2 text-caption-1-regular text-text-tertiary">
          未收到邮件？请先检查垃圾邮件箱，或点击下方按钮重新发送（链接 1
          小时内有效）。
        </p>

        <div className="mt-6 flex flex-col gap-2">
          <Button
            className="w-full justify-center"
            leadingIcon={RiSendPlaneLine}
            onClick={() => void resend()}
            disabled={sending || cooldown > 0}
          >
            {sending
              ? '发送中…'
              : cooldown > 0
                ? `${cooldown}s 后可重新发送`
                : '重新发送验证邮件'}
          </Button>
          <PowStatusLine
            status={pow.status}
            onRetry={pow.retry}
            className="justify-center"
          />
          <Button
            variant="ghost"
            className="w-full justify-center"
            leadingIcon={RiLogoutBoxLine}
            onClick={() => void signOut()}
          >
            退出登录
          </Button>
        </div>
      </div>
    </div>
  )
}

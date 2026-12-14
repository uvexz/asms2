import { useState } from 'react'
import type { FormEvent } from 'react'
import { createFileRoute, Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { RiArrowLeftLine, RiMailSendLine } from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Input } from '#/components/base/input/input'
import { toast } from '#/components/base/toast/toast'
import { ThemeCorner } from '#/components/application/theme/theme-corner'
import { authClient } from '#/lib/auth-client'
import { usePowHeaders } from '#/lib/pow-client'
import { PowHint } from '#/components/application/auth/pow-status'
import { loginConfigQuery } from '#/lib/api'
import { pageHead } from '#/lib/page-title'

export const Route = createFileRoute('/forgot-password')({
  head: pageHead('auth:forgot.title'),
  loader: ({ context }) => context.queryClient.query(loginConfigQuery),
  component: ForgotPasswordPage,
})

function ForgotPasswordPage() {
  const auth = Route.useLoaderData()
  const emailEnabled = auth.emailPassword.enabled
  const canSend = auth.emailPassword.canSend
  const [email, setEmail] = useState('')
  const [loading, setLoading] = useState(false)
  const [sentTo, setSentTo] = useState<string | null>(null)
  const pow = usePowHeaders()
  const { t } = useTranslation('auth')

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (loading) return
    const address = email.trim()
    if (!address) {
      toast.error(t('forgot.enterEmail'))
      return
    }
    setLoading(true)
    try {
      const { error } = await authClient.requestPasswordReset({
        email: address,
        redirectTo: '/reset-password',
        fetchOptions: { headers: await pow.getHeaders() },
      })
      if (error) {
        toast.error(t('forgot.sendFailed'))
        return
      }
      // 无论邮箱是否存在都展示同样的结果，避免枚举账号
      setSentTo(address)
    } catch {
      toast.error(t('forgot.networkFailed'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-background-full px-4 py-10">
      <ThemeCorner />
      <div className="w-full max-w-[460px] rounded-3xl border border-border-button-default bg-background-primary-default p-6 shadow-xs sm:p-8">
        <RiMailSendLine
          className="size-8 text-foreground-icon-primary"
          aria-hidden
        />

        {sentTo ? (
          <>
            <h1 className="mt-4 text-title-2-medium text-text-primary">
              {t('forgot.checkInbox')}
            </h1>
            <p className="mt-2 text-body-regular text-text-secondary">
              {t('forgot.ifRegistered', { email: sentTo })}
            </p>
            <p className="mt-2 text-caption-1-regular text-text-tertiary">
              {t('forgot.notReceived')}
            </p>
            <div className="mt-6 flex flex-col gap-2">
              <Button
                variant="secondary"
                className="w-full justify-center"
                onClick={() => setSentTo(null)}
              >
                {t('forgot.retryOther')}
              </Button>
              <Link
                to="/login"
                className="text-center text-body-regular text-accent-600 hover:underline"
              >
                {t('forgot.backToLogin')}
              </Link>
            </div>
          </>
        ) : !emailEnabled ? (
          <>
            <h1 className="mt-4 text-title-2-medium text-text-primary">
              {t('forgot.disabledTitle')}
            </h1>
            <p className="mt-2 text-body-regular text-text-secondary">
              {t('forgot.disabledDescription')}
            </p>
            <Link
              to="/login"
              className="mt-6 inline-flex items-center gap-1 text-body-regular text-accent-600 hover:underline"
            >
              <RiArrowLeftLine className="size-4" aria-hidden />
              {t('forgot.backToLogin')}
            </Link>
          </>
        ) : !canSend ? (
          <>
            <h1 className="mt-4 text-title-2-medium text-text-primary">
              {t('forgot.cannotSendTitle')}
            </h1>
            <p className="mt-2 text-body-regular text-text-secondary">
              {t('forgot.cannotSendDescription')}
            </p>
            <p className="mt-2 text-caption-1-regular text-text-tertiary">
              {t('forgot.contactAdmin')}
            </p>
            <Link
              to="/login"
              className="mt-6 inline-flex items-center gap-1 text-body-regular text-accent-600 hover:underline"
            >
              <RiArrowLeftLine className="size-4" aria-hidden />
              {t('forgot.backToLogin')}
            </Link>
          </>
        ) : (
          <>
            <h1 className="mt-4 text-title-2-medium text-text-primary">
              {t('forgot.title')}
            </h1>
            <p className="mt-2 text-body-regular text-text-secondary">
              {t('forgot.emailHelp')}
            </p>
            <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-4">
              <Input
                name="email"
                type="email"
                label={t('forgot.email')}
                placeholder="you@company.com"
                autoComplete="email"
                autoCorrect="off"
                spellCheck="false"
                value={email}
                onChange={setEmail}
                isRequired
              />
              <Button
                type="submit"
                className="w-full justify-center"
                leadingIcon={RiMailSendLine}
                disabled={loading}
              >
                {loading ? t('forgot.sending') : t('forgot.send')}
              </Button>
              <PowHint status={pow.status} onRetry={pow.retry} />
            </form>
            <Link
              to="/login"
              className="mt-6 inline-flex items-center gap-1 text-body-regular text-accent-600 hover:underline"
            >
              <RiArrowLeftLine className="size-4" aria-hidden />
              {t('forgot.backToLogin')}
            </Link>
          </>
        )}
      </div>
    </div>
  )
}

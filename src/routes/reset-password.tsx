import { useState } from 'react'
import type { FormEvent } from 'react'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { RiLockPasswordLine } from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Input } from '#/components/base/input/input'
import { toast } from '#/components/base/toast/toast'
import { ThemeCorner } from '#/components/application/theme/theme-corner'
import { authClient } from '#/lib/auth-client'
import { pageHead } from '#/lib/page-title'

export const Route = createFileRoute('/reset-password')({
  head: pageHead('auth:reset.title'),
  validateSearch: (
    search: Record<string, unknown>,
  ): { token?: string; error?: string } => ({
    token: typeof search.token === 'string' ? search.token : undefined,
    error: typeof search.error === 'string' ? search.error : undefined,
  }),
  component: ResetPasswordPage,
})

function ResetPasswordPage() {
  const navigate = useNavigate()
  const { token, error: linkError } = Route.useSearch()
  const [loading, setLoading] = useState(false)
  const { t } = useTranslation('auth')

  const invalid = !token || Boolean(linkError)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!token || loading) return
    const data = new FormData(event.currentTarget)
    const password = String(data.get('password') ?? '')
    const confirmPassword = String(data.get('confirmPassword') ?? '')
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
      const { error } = await authClient.resetPassword({
        newPassword: password,
        token,
      })
      if (error) {
        toast.error(t('reset.resetFailed'))
        return
      }
      toast.success(t('reset.success'))
      await navigate({ to: '/login' })
    } catch {
      toast.error(t('reset.networkFailed'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-background-full px-4 py-10">
      <ThemeCorner />
      <div className="w-full max-w-[460px] rounded-3xl border border-border-button-default bg-background-primary-default p-6 shadow-xs sm:p-8">
        <RiLockPasswordLine
          className="size-8 text-foreground-icon-primary"
          aria-hidden
        />

        {invalid ? (
          <>
            <h1 className="mt-4 text-title-2-medium text-text-primary">
              {t('reset.invalidTitle')}
            </h1>
            <p className="mt-2 text-body-regular text-text-secondary">
              {t('reset.invalidDescription')}
            </p>
            <Button
              className="mt-6 w-full justify-center"
              onClick={() => void navigate({ to: '/forgot-password' })}
            >
              {t('reset.resend')}
            </Button>
            <Link
              to="/login"
              className="mt-4 block text-center text-body-regular text-accent-600 hover:underline"
            >
              {t('reset.backToLogin')}
            </Link>
          </>
        ) : (
          <>
            <h1 className="mt-4 text-title-2-medium text-text-primary">
              {t('reset.newPasswordTitle')}
            </h1>
            <p className="mt-2 text-body-regular text-text-secondary">
              {t('reset.newPasswordDescription')}
            </p>
            <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-4">
              <Input
                name="password"
                type="password"
                label={t('reset.newPassword')}
                placeholder={t('reset.newPasswordPlaceholder')}
                autoComplete="new-password"
                spellCheck="false"
                isRequired
              />
              <Input
                name="confirmPassword"
                type="password"
                label={t('reset.confirmNewPassword')}
                placeholder={t('reset.confirmNewPasswordPlaceholder')}
                autoComplete="new-password"
                spellCheck="false"
                isRequired
              />
              <Button
                type="submit"
                className="w-full justify-center"
                disabled={loading}
              >
                {loading ? t('reset.saving') : t('reset.submit')}
              </Button>
            </form>
            <Link
              to="/login"
              className="mt-6 block text-center text-body-regular text-accent-600 hover:underline"
            >
              {t('reset.backToLogin')}
            </Link>
          </>
        )}
      </div>
    </div>
  )
}

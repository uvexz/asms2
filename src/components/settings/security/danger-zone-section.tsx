import { useState } from 'react'
import { useNavigate, useRouter, getRouteApi } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { RiDeleteBinLine, RiErrorWarningLine } from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import { Input } from '#/components/base/input/input'
import {
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from '#/components/base/modal/modal'
import { toast } from '#/components/base/toast/toast'
import { PageSection } from '#/components/application/ui/page-section'
import { clearUserCaches, unwrap } from '#/lib/api'
import { queryKeys } from '#/lib/query-keys'
import { deleteAccountFn, listSsoAccountsFn } from '#/server/fns/account'
import { localizeError } from '#/i18n/errors'

const routeApi = getRouteApi('/settings/security')

/* --------------------------------------------------------------- danger zone */

/**
 * 注销账号的三次确认。
 *
 * 每一步都要求用户做一次显式动作，中途没有「默认通过」的路径：
 *   1. 阅读后果 → 点「我已了解，继续」
 *   2. 输入账号邮箱 → 点「继续」
 *   3. 输入当前密码（有密码的账号）→ 点「永久注销」
 *
 * 服务端会再校验一次（三次计数 + 邮箱一致 + 密码），前端这层只是让误操作
 * 在最后一步之前就能被拦住。
 */
const DELETE_STEP_KEYS = [
  {
    titleKey: 'security.dangerStep1Title',
    descKey: 'security.dangerStep1Desc',
  },
  {
    titleKey: 'security.dangerStep2Title',
    descKey: 'security.dangerStep2Desc',
  },
  {
    titleKey: 'security.dangerStep3Title',
    descKey: 'security.dangerStep3Desc',
  },
] as const

export function DangerZoneSection() {
  const { session } = routeApi.useRouteContext()
  const queryClient = useQueryClient()
  const router = useRouter()
  const navigate = useNavigate()
  const { t } = useTranslation('settings')

  // 与「第三方账号」共用缓存：用它判断账号有没有可校验的密码
  const ssoQuery = useQuery({
    queryKey: queryKeys.ssoAccounts,
    queryFn: async () => unwrap(await listSsoAccountsFn()),
    staleTime: 20_000,
  })
  const hasPassword = (ssoQuery.data?.accounts ?? []).some(
    (row) => row.providerId === 'credential',
  )

  const [open, setOpen] = useState(false)
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [deleting, setDeleting] = useState(false)

  const emailMatches =
    email.trim().toLowerCase() === (session?.email ?? '').trim().toLowerCase()

  function reset() {
    setOpen(false)
    setStep(1)
    setEmail('')
    setPassword('')
    setDeleting(false)
  }

  function canAdvance() {
    if (deleting) return false
    if (step === 1) return true
    if (step === 2) return emailMatches
    return hasPassword ? password.length > 0 : true
  }

  async function submit() {
    if (deleting) return
    if (step < 3) {
      setStep((prev) => (prev + 1) as 1 | 2 | 3)
      return
    }

    setDeleting(true)
    try {
      const result = await deleteAccountFn({
        data: {
          confirmations: 3,
          email: email.trim(),
          ...(hasPassword ? { password } : {}),
        },
      })
      if (!result.ok) {
        toast.error(localizeError(t, result.error))
        setDeleting(false)
        return
      }
      // 会话行已随账号删除，清掉本地用户数据后再回登录页
      clearUserCaches(queryClient)
      await router.invalidate().catch(() => undefined)
      toast.success(t('security.dangerDeleted'))
      await navigate({ to: '/login' })
    } catch {
      toast.error(t('security.dangerFailed'))
      setDeleting(false)
    }
  }

  const current = DELETE_STEP_KEYS[step - 1]

  return (
    <PageSection
      title={t('security.dangerTitle')}
      description={t('security.dangerDescription')}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-error-default bg-notification-error-background px-3 py-3">
        <div className="flex min-w-0 items-start gap-2">
          <RiErrorWarningLine
            className="mt-0.5 size-4 shrink-0 text-notification-error-foreground"
            aria-hidden
          />
          <p className="text-caption-1-regular text-text-secondary">
            {t('security.dangerRelease')}
          </p>
        </div>
        <Button
          variant="danger"
          leadingIcon={RiDeleteBinLine}
          onClick={() => setOpen(true)}
          disabled={ssoQuery.isLoading}
        >
          {t('security.dangerDeleteAction')}
        </Button>
      </div>

      <Modal
        isOpen={open}
        onOpenChange={(next) => {
          if (!next) reset()
        }}
        size="sm"
        role="alertdialog"
        isDismissable={false}
        isKeyboardDismissDisabled={deleting}
      >
        <ModalHeader
          title={t(current.titleKey as never)}
          description={t(current.descKey as never)}
          icon={RiErrorWarningLine}
          tone="danger"
          showCloseButton={false}
        >
          <div className="mt-2">
            <Chip color={step === 3 ? 'rose' : 'gray'}>
              {t('security.dangerStep', { step })}
            </Chip>
          </div>
        </ModalHeader>

        <ModalBody>
          {step === 1 ? (
            <ul className="flex list-disc flex-col gap-1.5 ps-5 text-caption-1-regular text-text-secondary">
              <li>{t('security.dangerList1')}</li>
              <li>{t('security.dangerList2')}</li>
              <li>{t('security.dangerList3')}</li>
              <li>{t('security.dangerList4')}</li>
            </ul>
          ) : step === 2 ? (
            <div className="flex flex-col gap-2">
              <p className="text-caption-1-regular text-text-tertiary">
                {t('security.dangerTypePrefix')}
                <span className="mx-1 font-mono text-text-secondary" dir="ltr">
                  {session?.email}
                </span>
                {t('security.dangerTypeSuffix')}
              </p>
              <Input
                label={t('security.dangerAccountEmail')}
                value={email}
                onChange={setEmail}
                autoCorrect="off"
                spellCheck="false"
                autoComplete="off"
                inputMode="email"
              />
              {email.length > 0 && !emailMatches ? (
                <p className="text-caption-1-regular text-text-error-primary">
                  {t('security.dangerMismatch')}
                </p>
              ) : null}
            </div>
          ) : hasPassword ? (
            <Input
              label={t('security.dangerCurrentPassword')}
              type="password"
              value={password}
              onChange={setPassword}
              autoComplete="current-password"
            />
          ) : (
            <p className="text-caption-1-regular text-text-secondary">
              {t('security.dangerNoPassword')}
            </p>
          )}
        </ModalBody>

        <ModalFooter>
          <Button
            variant="secondary"
            onClick={() => {
              if (step === 1) {
                reset()
                return
              }
              setStep((prev) => (prev - 1) as 1 | 2 | 3)
            }}
            disabled={deleting}
          >
            {step === 1 ? t('security.dangerCancel') : t('security.dangerBack')}
          </Button>
          <Button
            variant="danger"
            onClick={() => void submit()}
            disabled={!canAdvance()}
            aria-busy={deleting || undefined}
          >
            {deleting
              ? t('security.dangerDeleting')
              : step === 1
                ? t('security.dangerUnderstand')
                : step === 2
                  ? t('security.dangerContinue')
                  : t('security.dangerPermanently')}
          </Button>
        </ModalFooter>
      </Modal>
    </PageSection>
  )
}

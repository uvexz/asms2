import { useState } from 'react'
import { useNavigate, useRouter, getRouteApi } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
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
const DELETE_STEPS = [
  {
    title: '注销账号（第 1 / 3 步）',
    description: '这一步之后无法撤销，请先确认你真的不再需要这个账号。',
  },
  {
    title: '确认账号邮箱（第 2 / 3 步）',
    description: '输入当前账号的邮箱地址，确认你注销的是正确的账号。',
  },
  {
    title: '验证身份（第 3 / 3 步）',
    description: '输入当前登录密码完成最后一次确认。',
  },
] as const

export function DangerZoneSection() {
  const { session } = routeApi.useRouteContext()
  const queryClient = useQueryClient()
  const router = useRouter()
  const navigate = useNavigate()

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
        toast.error(result.error.message)
        setDeleting(false)
        return
      }
      // 会话行已随账号删除，清掉本地用户数据后再回登录页
      clearUserCaches(queryClient)
      await router.invalidate().catch(() => undefined)
      toast.success('账号已注销')
      await navigate({ to: '/login' })
    } catch {
      toast.error('注销失败，请检查网络后重试')
      setDeleting(false)
    }
  }

  const current = DELETE_STEPS[step - 1]

  return (
    <PageSection
      title="注销账号"
      description="永久删除账号及其全部数据：邮箱地址、邮件正文与附件、API Key、Telegram 绑定与登录会话都会一并清除，且无法恢复"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-error-default bg-notification-error-background px-3 py-3">
        <div className="flex min-w-0 items-start gap-2">
          <RiErrorWarningLine
            className="mt-0.5 size-4 shrink-0 text-notification-error-foreground"
            aria-hidden
          />
          <p className="text-caption-1-regular text-text-secondary">
            注销后该邮箱地址会被释放，其他人可以重新注册；
            <br className="hidden sm:block" />
            升级码兑换记录、等级与配额都会清零，客服无法代为恢复。
          </p>
        </div>
        <Button
          variant="danger"
          leadingIcon={RiDeleteBinLine}
          onClick={() => setOpen(true)}
          disabled={ssoQuery.isLoading}
        >
          注销当前账户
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
          title={current.title}
          description={current.description}
          icon={RiErrorWarningLine}
          tone="danger"
          showCloseButton={false}
        >
          <div className="mt-2">
            <Chip color={step === 3 ? 'rose' : 'gray'}>
              第 {step} / 3 次确认
            </Chip>
          </div>
        </ModalHeader>

        <ModalBody>
          {step === 1 ? (
            <ul className="flex list-disc flex-col gap-1.5 ps-5 text-caption-1-regular text-text-secondary">
              <li>全部邮箱与其中的邮件、附件会立即删除，无法找回</li>
              <li>API Key、Telegram 绑定、Passkey 与登录会话一并失效</li>
              <li>当前等级、配额与升级码兑换记录清零</li>
              <li>邮箱地址重新开放注册，可能被他人占用</li>
            </ul>
          ) : step === 2 ? (
            <div className="flex flex-col gap-2">
              <p className="text-caption-1-regular text-text-tertiary">
                请输入
                <span className="mx-1 font-mono text-text-secondary" dir="ltr">
                  {session?.email}
                </span>
                以确认。
              </p>
              <Input
                label="账号邮箱"
                value={email}
                onChange={setEmail}
                autoCorrect="off"
                spellCheck="false"
                autoComplete="off"
                inputMode="email"
              />
              {email.length > 0 && !emailMatches ? (
                <p className="text-caption-1-regular text-text-error-primary">
                  与当前账号邮箱不一致。
                </p>
              ) : null}
            </div>
          ) : hasPassword ? (
            <Input
              label="当前登录密码"
              type="password"
              value={password}
              onChange={setPassword}
              autoComplete="current-password"
            />
          ) : (
            <p className="text-caption-1-regular text-text-secondary">
              你的账号没有密码（通过第三方登录或
              Passkey）。点击「永久注销」即完成最后一次确认。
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
            {step === 1 ? '取消' : '上一步'}
          </Button>
          <Button
            variant="danger"
            onClick={() => void submit()}
            disabled={!canAdvance()}
            aria-busy={deleting || undefined}
          >
            {deleting
              ? '注销中…'
              : step === 1
                ? '我已了解，继续'
                : step === 2
                  ? '继续'
                  : '永久注销'}
          </Button>
        </ModalFooter>
      </Modal>
    </PageSection>
  )
}

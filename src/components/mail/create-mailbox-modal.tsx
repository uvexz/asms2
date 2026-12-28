import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { RiAddLine, RiRefreshLine, RiRobot2Line } from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import { Input } from '#/components/base/input/input'
import {
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from '#/components/base/modal/modal'
import {
  SegmentedControl,
  SegmentedControlItem,
} from '#/components/base/segmented-control/segmented-control'
import { Select, SelectItem } from '#/components/base/select/select'
import { toast } from '#/components/base/toast/toast'
import { Spinner } from '#/components/base/spinner/spinner'
import { ErrorState } from '#/components/application/errors/error-state'
import { createMailboxFn } from '#/server/fns/mail'
import { domainsQuery, prependMailboxToCaches, quotaQuery } from '#/lib/api'
import {
  LEVEL_DEFAULTS,
  MAILBOX_SENDER_NAME_MAX_LENGTH,
  PREFIX_MAX_LENGTH,
} from '#/lib/limits'
import { queryKeys } from '#/lib/query-keys'
import { randomNameLocalPart } from '#/lib/name-prefix'
import { localizeError } from '#/i18n/errors'

import { requestMailRefresh } from './refresh-bus'

const rootApi = getRouteApi('__root__')

export function CreateMailboxModal({
  isOpen,
  onOpenChange,
}: {
  isOpen: boolean
  onOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { t } = useTranslation(['mail', 'common'])
  const ttlLabel = (minutes: number) =>
    minutes % 60 === 0
      ? t('create.ttlHours', { count: minutes / 60 })
      : t('create.ttlMinutes', { count: minutes })
  const { site } = rootApi.useLoaderData()
  const { session } = rootApi.useRouteContext()
  const [kind, setKind] = useState<'permanent' | 'temp' | 'agent'>('permanent')
  const [prefix, setPrefix] = useState('')
  const [domainId, setDomainId] = useState<string | null>(null)
  const [senderName, setSenderName] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const allowDomainChoice = site.allowUserDomainChoice
  // 前缀最短长度按账号等级解析；加载完成前用等级默认值占位
  const quota = useQuery({ ...quotaQuery, enabled: isOpen })
  const tempPrefixMin =
    quota.data?.tempPrefixMin ?? LEVEL_DEFAULTS.tempPrefixMin
  const permanentPrefixMin =
    quota.data?.permanentPrefixMin ?? LEVEL_DEFAULTS.permanentPrefixMin
  // effect 只应在打开弹窗/切换类型时初始化，不应因为配额异步返回
  // 就覆盖用户已经输入的前缀与已选域名。
  const tempPrefixMinRef = useRef(tempPrefixMin)
  tempPrefixMinRef.current = tempPrefixMin

  // Agent 标签页只展示介绍与跳转，不拉取主/别名新建域名列表
  const formKind: 'permanent' | 'temp' = kind === 'temp' ? 'temp' : 'permanent'
  const domains = useQuery({
    ...domainsQuery(formKind),
    enabled: isOpen && kind !== 'agent',
  })

  useEffect(() => {
    if (!isOpen) return
    setSenderName('')
    if (kind === 'agent') return
    if (kind === 'permanent') {
      setPrefix('')
      setDomainId(null)
      return
    }
    try {
      setPrefix(
        randomNameLocalPart({
          minLength: tempPrefixMinRef.current,
          maxLength: PREFIX_MAX_LENGTH,
        }),
      )
    } catch {
      setPrefix('')
    }
    setDomainId(null)
  }, [kind, isOpen])

  const selectedDomain = useMemo(() => {
    const list = domains.data ?? []
    return list.find((item) => item.id === domainId) ?? list.at(0)
  }, [domainId, domains.data])

  function goToAgentApiSettings() {
    onOpenChange(false)
    void navigate({ to: '/settings/api', hash: 'agent' })
  }

  async function submit() {
    if (submitting || kind === 'agent') return
    if (!prefix.trim()) {
      toast.error(t('create.prefixRequired'))
      return
    }
    setSubmitting(true)
    try {
      const result = await createMailboxFn({
        data: {
          kind,
          localPart: prefix.trim(),
          domainId: selectedDomain?.id,
          displayName:
            kind === 'permanent' && senderName.trim()
              ? senderName.trim()
              : undefined,
        },
      })
      if (!result.ok) {
        toast.error(localizeError(t, result.error))
        return
      }

      toast.success(t('create.created', { address: result.data.address }))
      await navigator.clipboard
        .writeText(result.data.address)
        .catch(() => undefined)
      prependMailboxToCaches(queryClient, result.data)
      // 第一个主邮箱会收到系统欢迎邮件,刷新列表让它在当前视图里立即出现
      if (result.data.unreadCount > 0) requestMailRefresh()
      void queryClient.invalidateQueries({ queryKey: queryKeys.quota })
      onOpenChange(false)
    } catch {
      toast.error(t('create.createFailed'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal isOpen={isOpen} onOpenChange={onOpenChange} size="md">
      {(renderProps) => (
        <>
          <ModalHeader
            title={t('create.title')}
            description={
              kind === 'agent'
                ? t('create.agentHeaderDesc')
                : kind === 'temp'
                  ? t('create.tempDescription', {
                      ttl: ttlLabel(site.tempTtlMinutes),
                    })
                  : t('create.permanentDescription')
            }
            icon={kind === 'agent' ? RiRobot2Line : RiAddLine}
          />
          <ModalBody className="flex flex-col gap-4">
            <SegmentedControl
              selectedKeys={[kind]}
              onSelectionChange={(keys) => {
                const next = Array.from(keys)[0]
                if (
                  next === 'permanent' ||
                  next === 'temp' ||
                  next === 'agent'
                ) {
                  setKind(next)
                }
              }}
              aria-label={t('create.type')}
            >
              <SegmentedControlItem id="permanent">
                {t('create.permanent')}
              </SegmentedControlItem>
              <SegmentedControlItem id="temp">
                {t('create.temp')}
              </SegmentedControlItem>
              <SegmentedControlItem id="agent">
                {t('create.agent')}
              </SegmentedControlItem>
            </SegmentedControl>

            {kind === 'agent' ? (
              <div className="flex flex-col gap-3 rounded-xl border border-border-button-default bg-background-secondary-default p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-body-medium text-text-primary">
                    {t('create.agentTitle')}
                  </p>
                  <Chip color="purple" variant="caption">
                    {t('create.agentBadge')}
                  </Chip>
                </div>
                <p className="text-caption-1-regular text-text-secondary">
                  {t('create.agentIntro')}
                </p>
                <ul className="flex list-disc flex-col gap-1.5 ps-5 text-caption-1-regular text-text-tertiary">
                  <li>{t('create.agentPoint1')}</li>
                  <li>{t('create.agentPoint2')}</li>
                  <li>{t('create.agentPoint3')}</li>
                </ul>
              </div>
            ) : (
              <>
                <div className="flex items-end gap-2">
                  <Input
                    label={t('create.prefix')}
                    placeholder={t('create.prefixHint', {
                      min: kind === 'temp' ? tempPrefixMin : permanentPrefixMin,
                    })}
                    value={prefix}
                    onChange={setPrefix}
                    className="flex-1"
                    inputDir="ltr"
                    autoCorrect="off"
                    spellCheck="false"
                    hint={
                      selectedDomain
                        ? t('create.fullAddress', {
                            prefix: prefix || '…',
                            domain: selectedDomain.hostname,
                          })
                        : t('create.noDomainHint')
                    }
                  />
                  {kind === 'temp' ? (
                    <Button
                      variant="secondary"
                      leadingIcon={RiRefreshLine}
                      onClick={() =>
                        setPrefix(
                          randomNameLocalPart({
                            minLength: tempPrefixMin,
                            maxLength: PREFIX_MAX_LENGTH,
                          }),
                        )
                      }
                      className="mb-5"
                    >
                      {t('create.random')}
                    </Button>
                  ) : null}
                </div>

                <Select
                  label={t('create.domain')}
                  placeholder={t('create.selectDomain')}
                  selectedKey={selectedDomain?.id ?? null}
                  onSelectionChange={(key) => setDomainId(String(key))}
                  isDisabled={
                    !allowDomainChoice ||
                    !domains.data ||
                    domains.data.length === 0
                  }
                >
                  {(domains.data ?? []).map((item) => (
                    <SelectItem
                      key={item.id}
                      id={item.id}
                      textValue={item.hostname}
                    >
                      {item.hostname}
                    </SelectItem>
                  ))}
                </Select>

                {kind === 'permanent' ? (
                  <Input
                    label={t('create.senderName')}
                    placeholder={session?.name ?? ''}
                    value={senderName}
                    onChange={setSenderName}
                    maxLength={MAILBOX_SENDER_NAME_MAX_LENGTH}
                    autoComplete="off"
                    hint={t('create.senderNameHint')}
                  />
                ) : null}

                {domains.isLoading ? (
                  <div className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
                    <Spinner className="size-4" /> {t('create.loadingDomains')}
                  </div>
                ) : null}
                {domains.isError ? (
                  <ErrorState
                    compact
                    error={domains.error}
                    title={t('create.domainsError')}
                    onRetry={() => void domains.refetch()}
                  />
                ) : null}
                {!domains.isLoading &&
                !domains.isError &&
                (domains.data ?? []).length === 0 ? (
                  <p className="rounded-lg bg-background-tertiary-default p-3 text-caption-1-regular text-text-secondary">
                    {t('create.noDomains')}
                  </p>
                ) : null}
              </>
            )}
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={renderProps.close}>
              {t('common:actions.cancel')}
            </Button>
            {kind === 'agent' ? (
              <Button leadingIcon={RiRobot2Line} onClick={goToAgentApiSettings}>
                {t('create.agentGoApi')}
              </Button>
            ) : (
              <Button onClick={submit} disabled={submitting || !selectedDomain}>
                {submitting ? t('create.creating') : t('create.submit')}
              </Button>
            )}
          </ModalFooter>
        </>
      )}
    </Modal>
  )
}

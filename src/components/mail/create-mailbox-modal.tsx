import { useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { RiAddLine, RiRefreshLine } from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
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
import { createMailboxFn } from '#/server/fns/mail'
import { domainsQuery, prependMailboxToCaches, quotaQuery } from '#/lib/api'
import { LEVEL_DEFAULTS } from '#/lib/limits'
import { queryKeys } from '#/lib/query-keys'
import { randomNameLocalPart } from '#/lib/name-prefix'

import { requestMailRefresh } from './refresh-bus'

const rootApi = getRouteApi('__root__')

function ttlLabel(minutes: number): string {
  if (minutes % 60 === 0) return `${minutes / 60} 小时`
  return `${minutes} 分钟`
}

export function CreateMailboxModal({
  isOpen,
  onOpenChange,
}: {
  isOpen: boolean
  onOpenChange: (open: boolean) => void
}) {
  const queryClient = useQueryClient()
  const { site } = rootApi.useLoaderData()
  const [kind, setKind] = useState<'permanent' | 'temp'>('permanent')
  const [prefix, setPrefix] = useState('')
  const [domainId, setDomainId] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const allowDomainChoice = site.allowUserDomainChoice
  // 前缀最短长度按账号等级解析；加载完成前用等级默认值占位
  const quota = useQuery({ ...quotaQuery, enabled: isOpen })
  const tempPrefixMin = Math.max(
    quota.data?.tempPrefixMin ?? LEVEL_DEFAULTS.tempPrefixMin,
    8,
  )
  const permanentPrefixMin =
    quota.data?.permanentPrefixMin ?? LEVEL_DEFAULTS.permanentPrefixMin
  const prefixMax = quota.data?.prefixMax ?? LEVEL_DEFAULTS.prefixMax

  const domains = useQuery({ ...domainsQuery(kind), enabled: isOpen })

  useEffect(() => {
    if (!isOpen) return
    if (kind === 'permanent') {
      setPrefix('')
      setDomainId(null)
      return
    }
    try {
      setPrefix(
        randomNameLocalPart({
          minLength: tempPrefixMin,
          maxLength: prefixMax,
        }),
      )
    } catch {
      // 等级数据异常（prefixMax < 8）时不要让随机生成把弹窗打崩
      setPrefix('')
    }
    setDomainId(null)
  }, [kind, isOpen, tempPrefixMin, prefixMax])

  const selectedDomain = useMemo(() => {
    const list = domains.data ?? []
    return list.find((item) => item.id === domainId) ?? list.at(0)
  }, [domainId, domains.data])

  async function submit() {
    if (submitting) return
    if (!prefix.trim()) {
      toast.error('请填写邮箱前缀')
      return
    }
    setSubmitting(true)
    try {
      const result = await createMailboxFn({
        data: {
          kind,
          localPart: prefix.trim(),
          domainId: selectedDomain?.id,
        },
      })
      if (!result.ok) {
        toast.error(result.error.message)
        return
      }

      toast.success(`已创建 ${result.data.address}`)
      await navigator.clipboard
        .writeText(result.data.address)
        .catch(() => undefined)
      prependMailboxToCaches(queryClient, result.data)
      // 第一个长期邮箱会收到系统欢迎邮件,刷新列表让它在当前视图里立即出现
      if (result.data.unreadCount > 0) requestMailRefresh()
      void queryClient.invalidateQueries({ queryKey: queryKeys.quota })
      onOpenChange(false)
    } catch {
      toast.error('创建邮箱失败，请检查网络后重试')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal isOpen={isOpen} onOpenChange={onOpenChange} size="md">
      {(renderProps) => (
        <>
          <ModalHeader
            title="新建邮箱"
            description={
              kind === 'temp'
                ? `适合注册账号、接收验证码。创建后 ${ttlLabel(site.tempTtlMinutes)} 内收到任意一封邮件即自动转为长期保留；超时未收到来信则自动失效。不占用长期邮箱名额。`
                : '适合日常通信与长期接收通知，支持正常收发邮件（受个人长期邮箱数量上限限制）。'
            }
            icon={RiAddLine}
          />
          <ModalBody className="flex flex-col gap-4">
            <SegmentedControl
              selectedKeys={[kind]}
              onSelectionChange={(keys) => {
                const next = Array.from(keys)[0]
                if (next === 'permanent' || next === 'temp') setKind(next)
              }}
              aria-label="邮箱类型"
            >
              <SegmentedControlItem id="permanent">
                长期邮箱
              </SegmentedControlItem>
              <SegmentedControlItem id="temp">临时邮箱</SegmentedControlItem>
            </SegmentedControl>

            <div className="flex items-end gap-2">
              <Input
                label="前缀"
                placeholder={
                  kind === 'temp'
                    ? `仅小写字母和数字，至少 ${tempPrefixMin} 位`
                    : `仅小写字母和数字，至少 ${permanentPrefixMin} 位`
                }
                value={prefix}
                onChange={setPrefix}
                className="flex-1"
                inputDir="ltr"
                autoCorrect="off"
                spellCheck="false"
                hint={
                  selectedDomain
                    ? `完整地址：${prefix || '…'}@${selectedDomain.hostname}`
                    : '暂无可用域名，暂无法创建'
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
                        maxLength: prefixMax,
                      }),
                    )
                  }
                  className="mb-5"
                >
                  随机
                </Button>
              ) : null}
            </div>

            <Select
              label="域名"
              placeholder="选择域名"
              selectedKey={selectedDomain?.id ?? null}
              onSelectionChange={(key) => setDomainId(String(key))}
              isDisabled={
                !allowDomainChoice || !domains.data || domains.data.length === 0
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

            {domains.isLoading ? (
              <div className="flex items-center gap-2 text-caption-1-regular text-text-tertiary">
                <Spinner className="size-4" /> 正在读取可用域名…
              </div>
            ) : null}
            {!domains.isLoading && (domains.data ?? []).length === 0 ? (
              <p className="rounded-lg bg-background-tertiary-default p-3 text-caption-1-regular text-text-secondary">
                当前暂无可用于新建此类邮箱的域名，请联系站点管理员配置。
              </p>
            ) : null}
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={renderProps.close}>
              取消
            </Button>
            <Button onClick={submit} disabled={submitting || !selectedDomain}>
              {submitting ? '创建中…' : '创建邮箱'}
            </Button>
          </ModalFooter>
        </>
      )}
    </Modal>
  )
}


import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import { Checkbox } from '#/components/base/checkbox/checkbox'
import { Modal, ModalBody, ModalFooter, ModalHeader } from '#/components/base/modal/modal'

import { DOMAIN_STATUS_COLOR, DOMAIN_STATUS_LABEL } from './constants'
import type { DiscoveryState } from './constants'


export function DiscoveryModal({
  state,
  importing,
  onOpenChange,
  onToggle,
  onToggleAll,
  onImport,
}: {
  state: DiscoveryState | null
  importing: boolean
  onOpenChange: (open: boolean) => void
  onToggle: (id: string, selected: boolean) => void
  onToggleAll: (selected: boolean) => void
  onImport: () => void
}) {
  const allSelected = state
    ? state.domains.length > 0 && state.selected.length === state.domains.length
    : false
  const someSelected = state ? state.selected.length > 0 && !allSelected : false

  return (
    <Modal isOpen={Boolean(state)} onOpenChange={onOpenChange} size="lg">
      {(renderProps) =>
        state ? (
          <>
            <ModalHeader
              title="发现服务商域名"
              description={`${state.providerLabel} 账号下还有 ${state.domains.length} 个域名未添加到本站，勾选后可以直接使用`}
            />
            <ModalBody className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <Checkbox
                  isSelected={allSelected}
                  isIndeterminate={someSelected}
                  onChange={onToggleAll}
                >
                  全选
                </Checkbox>
                <span className="text-caption-1-regular text-text-tertiary">
                  已选 {state.selected.length} / {state.domains.length}
                </span>
              </div>
              <div className="flex flex-col gap-2">
                {state.domains.map((item) => (
                  <div
                    key={item.providerDomainId}
                    className="flex items-center justify-between gap-3 rounded-xl border border-border-button-default px-3 py-2"
                  >
                    <Checkbox
                      isSelected={state.selected.includes(
                        item.providerDomainId,
                      )}
                      onChange={(selected) =>
                        onToggle(item.providerDomainId, selected)
                      }
                    >
                      <span dir="ltr">{item.hostname}</span>
                    </Checkbox>
                    <Chip color={DOMAIN_STATUS_COLOR[item.status] ?? 'gray'}>
                      {DOMAIN_STATUS_LABEL[item.status] ?? item.status}
                    </Chip>
                  </div>
                ))}
              </div>
              <p className="text-caption-1-regular text-text-tertiary">
                导入后将保留该域名在服务商处的验证状态与 DNS
                记录；默认允许创建新邮箱，收发开关默认关闭，请前往「域名管理」按需开启。
              </p>
            </ModalBody>
            <ModalFooter>
              <Button variant="secondary" onClick={renderProps.close}>
                暂不添加
              </Button>
              <Button
                onClick={onImport}
                disabled={importing || state.selected.length === 0}
              >
                {importing
                  ? '添加中…'
                  : `添加所选域名（${state.selected.length}）`}
              </Button>
            </ModalFooter>
          </>
        ) : null
      }
    </Modal>
  )
}

import { useTranslation } from 'react-i18next'

import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import { Checkbox } from '#/components/base/checkbox/checkbox'
import { Modal, ModalBody, ModalFooter, ModalHeader } from '#/components/base/modal/modal'

import { DOMAIN_STATUS_COLOR, DOMAIN_STATUS_KEYS } from './constants'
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
  const { t } = useTranslation('admin')
  const allSelected = state
    ? state.domains.length > 0 && state.selected.length === state.domains.length
    : false
  const someSelected = state ? state.selected.length > 0 && !allSelected : false
  function statusLabel(status: string) {
    const key = DOMAIN_STATUS_KEYS[status]
    return key ? t(key) : status
  }

  return (
    <Modal isOpen={Boolean(state)} onOpenChange={onOpenChange} size="lg">
      {(renderProps) =>
        state ? (
          <>
            <ModalHeader
              title={t('providers.discoverTitle')}
              description={t('providers.discoverDesc', {
            provider: state.providerLabel,
            count: state.domains.length,
          })}
            />
            <ModalBody className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <Checkbox
                  isSelected={allSelected}
                  isIndeterminate={someSelected}
                  onChange={onToggleAll}
                >
                  {t('providers.selectAll')}
                </Checkbox>
                <span className="text-caption-1-regular text-text-tertiary">
                  {t('providers.selectedCount', {
              selected: state.selected.length,
              count: state.domains.length,
            })}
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
                      {statusLabel(item.status)}
                    </Chip>
                  </div>
                ))}
              </div>
              <p className="text-caption-1-regular text-text-tertiary">
                {t('providers.importHint')}
              </p>
            </ModalBody>
            <ModalFooter>
              <Button variant="secondary" onClick={renderProps.close}>
                {t('providers.notNow')}
              </Button>
              <Button
                onClick={onImport}
                disabled={importing || state.selected.length === 0}
              >
                {importing
                  ? t('providers.adding')
                  : t('providers.addSelected', { count: state.selected.length })}
              </Button>
            </ModalFooter>
          </>
        ) : null
      }
    </Modal>
  )
}

import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RiStarFill } from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Input } from '#/components/base/input/input'
import { Modal, ModalBody, ModalFooter, ModalHeader } from '#/components/base/modal/modal'
import { Select, SelectItem } from '#/components/base/select/select'
import { Switch } from '#/components/base/switch/switch'
import { toast } from '#/components/base/toast/toast'

import { adminCreateLevelFn, adminUpdateLevelFn } from '#/server/fns/admin'

import { DomainPicker } from './domain-picker'
import type { LevelForm } from './level-form'
import { localizeError } from '#/i18n/errors'

function ToggleRow({
  label,
  hint,
  value,
  onChange,
}: {
  label: string
  hint: string
  value: boolean
  onChange: (value: boolean) => void
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div>
        <p className="text-body-regular text-text-primary">{label}</p>
        <p className="text-caption-1-regular text-text-tertiary">{hint}</p>
      </div>
      <Switch aria-label={label} isSelected={value} onChange={onChange} />
    </div>
  )
}

export function LevelEditor({
  form: initial,
  domainOptions,
  levelOptions,
  onClose,
  onSaved,
}: {
  form: LevelForm
  domainOptions: { id: string; hostname: string }[]
  levelOptions: { id: string; name: string; sortOrder: number }[]
  onClose: () => void
  onSaved: () => void
}) {
  const { t } = useTranslation('admin')
  const [form, setForm] = useState<LevelForm>(initial)
  const [saving, setSaving] = useState(false)

  function patch(next: Partial<LevelForm>) {
    setForm((prev) => ({ ...prev, ...next }))
  }

  // 目标必须严格高于本等级，否则两级互相指向会形成来回升级的循环
  const upgradeTargets = useMemo(
    () =>
      levelOptions.filter(
        (option) =>
          option.id !== form.id &&
          option.sortOrder > toNumber(form.sortOrder, 0),
      ),
    [levelOptions, form.id, form.sortOrder],
  )

  function toggleDomain(
    key: 'permanentDomainIds' | 'tempDomainIds' | 'agentDomainIds',
    id: string,
  ) {
    setForm((prev) => {
      const list = prev[key]
      const corruptedKey = `${key}Corrupted` as const
      return {
        ...prev,
        [key]: list.includes(id)
          ? list.filter((item) => item !== id)
          : [...list, id],
        // 管理员一旦手动改动，该白名单就视为已修复
        [corruptedKey]: false,
      }
    })
  }

  function toNumber(value: string, fallback: number): number {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : fallback
  }

  async function save() {
    if (saving) return
    if (!form.name.trim()) {
      toast.error(t('levelEditor.errName'))
      return
    }
    if (
      (form.permanentDomainIdsCorrupted &&
        form.permanentDomainIds.length === 0) ||
      (form.tempDomainIdsCorrupted && form.tempDomainIds.length === 0) ||
      (form.agentDomainIdsCorrupted && form.agentDomainIds.length === 0)
    ) {
      toast.error(t('levelEditor.errCorrupted'))
      return
    }

    const daysRaw = form.autoUpgradeAfterDays.trim()
    const autoDays = daysRaw === '' ? null : Number(daysRaw)
    if (autoDays !== null && (!Number.isInteger(autoDays) || autoDays < 1)) {
      toast.error(t('levelEditor.errAutoDays'))
      return
    }
    if (autoDays !== null && !form.autoUpgradeLevelId) {
      toast.error(t('levelEditor.errAutoTarget'))
      return
    }

    const permanentPrefixMin = toNumber(form.permanentPrefixMin, 3)
    const tempPrefixMin = toNumber(form.tempPrefixMin, 8)
    if (
      !Number.isInteger(permanentPrefixMin) ||
      permanentPrefixMin < 1 ||
      permanentPrefixMin > 32
    ) {
      toast.error(t('levelEditor.errPermPrefix'))
      return
    }
    if (
      !Number.isInteger(tempPrefixMin) ||
      tempPrefixMin < 1 ||
      tempPrefixMin > 32
    ) {
      toast.error(t('levelEditor.errTempPrefix'))
      return
    }

    setSaving(true)
    const payload = {
      name: form.name.trim(),
      description: form.description.trim() || null,
      permanentMailboxLimit: toNumber(form.permanentMailboxLimit, 0),
      tempCreatePerHour: toNumber(form.tempCreatePerHour, 20),
      agentCreatePerHour: toNumber(form.agentCreatePerHour, 10),
      dailySendLimit: toNumber(form.dailySendLimit, 0),
      permanentPrefixMin,
      tempPrefixMin,
      allowSend: form.allowSend,
      allowSendAttachments: form.allowSendAttachments,
      permanentDomainIds:
        form.permanentDomainIds.length > 0 ? form.permanentDomainIds : null,
      tempDomainIds: form.tempDomainIds.length > 0 ? form.tempDomainIds : null,
      agentDomainIds: form.agentDomainIds.length > 0 ? form.agentDomainIds : null,
      allowAttachments: form.allowAttachments,
      sortOrder: toNumber(form.sortOrder, 0),
      upgradeHint: form.upgradeHint.trim() || null,
      autoUpgradeAfterDays: autoDays,
      // 未填天数即关闭，目标等级一并清空，避免留下无效配置
      autoUpgradeLevelId: autoDays === null ? null : form.autoUpgradeLevelId,
    }
    try {
      const result = form.id
        ? await adminUpdateLevelFn({ data: { id: form.id, ...payload } })
        : await adminCreateLevelFn({ data: payload })
      if (!result.ok) {
        toast.error(localizeError(t, result.error))
        return
      }
      toast.success(
        form.id ? t('levelEditor.updated') : t('levelEditor.created'),
      )
      onSaved()
    } catch {
      toast.error(t('levelEditor.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      isOpen
      onOpenChange={(open) => (!open ? onClose() : undefined)}
      size="lg"
    >
      {(renderProps) => (
        <>
          <ModalHeader
            title={form.id ? t('levelEditor.editTitle') : t('levelEditor.newTitle')}
            description={t('levelEditor.desc')}
            icon={RiStarFill}
          />
          <ModalBody className="flex flex-col gap-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label={t('levelEditor.name')}
                value={form.name}
                onChange={(value) => patch({ name: value })}
                placeholder={t('levelEditor.namePlaceholder')}
              />
              <Input
                label={t('levelEditor.sort')}
                type="number"
                value={form.sortOrder}
                onChange={(value) => patch({ sortOrder: value })}
              />
            </div>
            <Input
              label={t('levelEditor.description')}
              value={form.description}
              onChange={(value) => patch({ description: value })}
              placeholder={t('levelEditor.descriptionPlaceholder')}
            />
            <div className="grid gap-3 sm:grid-cols-3">
              <Input
                label={t('levelEditor.permCount')}
                type="number"
                value={form.permanentMailboxLimit}
                onChange={(value) => patch({ permanentMailboxLimit: value })}
              />
              <Input
                label={t('levelEditor.tempPerHour')}
                type="number"
                value={form.tempCreatePerHour}
                onChange={(value) => patch({ tempCreatePerHour: value })}
              />
              <Input
                label={t('levelEditor.dailySend')}
                type="number"
                value={form.dailySendLimit}
                onChange={(value) => patch({ dailySendLimit: value })}
              />
            </div>
            <Input
              label={t('levelEditor.agentPerHour')}
              type="number"
              hint={t('levelEditor.agentPerHourHint')}
              value={form.agentCreatePerHour}
              onChange={(value) => patch({ agentCreatePerHour: value })}
            />

            <div className="flex flex-col gap-3 rounded-xl border border-border-button-default p-3">
              <span className="text-caption-1-semibold text-text-secondary">
                {t('levelEditor.prefixSection')}
              </span>
              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  label={t('levelEditor.permPrefix')}
                  type="number"
                  hint={t('levelEditor.prefixHint')}
                  value={form.permanentPrefixMin}
                  onChange={(value) => patch({ permanentPrefixMin: value })}
                />
                <Input
                  label={t('levelEditor.aliasPrefix')}
                  type="number"
                  hint={t('levelEditor.prefixHint')}
                  value={form.tempPrefixMin}
                  onChange={(value) => patch({ tempPrefixMin: value })}
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-caption-1-semibold text-text-secondary">
                {t('levelEditor.permDomains')}
              </span>
              {form.permanentDomainIdsCorrupted ? (
                <p className="text-caption-1-regular text-text-error-primary">
                  {t('levelEditor.domainCorrupted')}
                </p>
              ) : null}
              <DomainPicker
                options={domainOptions}
                selected={form.permanentDomainIds}
                onToggle={(id) => toggleDomain('permanentDomainIds', id)}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-caption-1-semibold text-text-secondary">
                {t('levelEditor.aliasDomains')}
              </span>
              {form.tempDomainIdsCorrupted ? (
                <p className="text-caption-1-regular text-text-error-primary">
                  {t('levelEditor.domainCorrupted')}
                </p>
              ) : null}
              <DomainPicker
                options={domainOptions}
                selected={form.tempDomainIds}
                onToggle={(id) => toggleDomain('tempDomainIds', id)}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-caption-1-semibold text-text-secondary">
                {t('levelEditor.agentDomains')}
              </span>
              {form.agentDomainIdsCorrupted ? (
                <p className="text-caption-1-regular text-text-error-primary">
                  {t('levelEditor.domainCorrupted')}
                </p>
              ) : null}
              <DomainPicker
                options={domainOptions}
                selected={form.agentDomainIds}
                onToggle={(id) => toggleDomain('agentDomainIds', id)}
              />
            </div>

            <div className="flex flex-col divide-y divide-separator-border rounded-xl border border-border-button-default px-3">
              <ToggleRow
                label={t('levelEditor.allowSend')}
                hint={t('levelEditor.allowSendHint')}
                value={form.allowSend}
                onChange={(value) => patch({ allowSend: value })}
              />
              <ToggleRow
                label={t('levelEditor.allowSendAttach')}
                hint={t('levelEditor.allowSendAttachHint')}
                value={form.allowSendAttachments}
                onChange={(value) => patch({ allowSendAttachments: value })}
              />
              <ToggleRow
                label={t('levelEditor.allowReceiveAttach')}
                hint={t('levelEditor.allowReceiveAttachHint')}
                value={form.allowAttachments}
                onChange={(value) => patch({ allowAttachments: value })}
              />
            </div>

            <Input
              label={t('levelEditor.upgradeHintLabel')}
              value={form.upgradeHint}
              onChange={(value) => patch({ upgradeHint: value })}
              placeholder={t('levelEditor.upgradeHintPlaceholder')}
            />

            <div className="flex flex-col gap-2 rounded-xl border border-border-button-default p-3">
              <span className="text-caption-1-semibold text-text-secondary">
                {t('levelEditor.autoUpgrade')}
              </span>
              <p className="text-caption-1-regular text-text-tertiary">
                {t('levelEditor.autoUpgradeDesc')}
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  label={t('levelEditor.stayDays')}
                  type="number"
                  value={form.autoUpgradeAfterDays}
                  onChange={(value) => patch({ autoUpgradeAfterDays: value })}
                />
                <Select
                  label={t('levelEditor.target')}
                  placeholder={t('levelEditor.noAuto')}
                  selectedKey={form.autoUpgradeLevelId || null}
                  onSelectionChange={(key) =>
                    patch({ autoUpgradeLevelId: String(key) })
                  }
                >
                  {upgradeTargets.map((option) => (
                    <SelectItem key={option.id} id={option.id}>
                      {option.name}
                    </SelectItem>
                  ))}
                </Select>
              </div>
              {upgradeTargets.length === 0 ? (
                <p className="text-caption-1-regular text-text-tertiary">
                  {t('levelEditor.noTarget')}
                </p>
              ) : null}
            </div>
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={renderProps.close}>
              {t('levelEditor.cancel')}
            </Button>
            <Button onClick={save} disabled={saving}>
              {saving ? t('levelEditor.saving') : t('levelEditor.save')}
            </Button>
          </ModalFooter>
        </>
      )}
    </Modal>
  )
}

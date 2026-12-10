import { useMemo, useState } from 'react'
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
    key: 'permanentDomainIds' | 'tempDomainIds',
    id: string,
  ) {
    setForm((prev) => {
      const list = prev[key]
      const corruptedKey =
        key === 'permanentDomainIds'
          ? 'permanentDomainIdsCorrupted'
          : 'tempDomainIdsCorrupted'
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
      toast.error('请填写等级名称')
      return
    }
    if (
      (form.permanentDomainIdsCorrupted &&
        form.permanentDomainIds.length === 0) ||
      (form.tempDomainIdsCorrupted && form.tempDomainIds.length === 0)
    ) {
      toast.error('域名白名单数据已损坏，请重新选择域名后再保存')
      return
    }

    const daysRaw = form.autoUpgradeAfterDays.trim()
    const autoDays = daysRaw === '' ? null : Number(daysRaw)
    if (autoDays !== null && (!Number.isInteger(autoDays) || autoDays < 1)) {
      toast.error('自动升级天数必须是大于 0 的整数')
      return
    }
    if (autoDays !== null && !form.autoUpgradeLevelId) {
      toast.error('请选择自动升级的目标等级')
      return
    }

    const permanentPrefixMin = toNumber(form.permanentPrefixMin, 3)
    const tempPrefixMin = toNumber(form.tempPrefixMin, 8)
    const prefixMax = toNumber(form.prefixMax, 32)
    const newAccountSendCooldownHours = toNumber(
      form.newAccountSendCooldownHours,
      0,
    )
    if (
      !Number.isInteger(permanentPrefixMin) ||
      permanentPrefixMin < 3 ||
      permanentPrefixMin > 32
    ) {
      toast.error('长期邮箱前缀最短长度必须是 3–32 的整数')
      return
    }
    if (
      !Number.isInteger(tempPrefixMin) ||
      tempPrefixMin < 8 ||
      tempPrefixMin > 32
    ) {
      toast.error('临时邮箱前缀最短长度必须是 8–32 的整数')
      return
    }
    if (
      !Number.isInteger(prefixMax) ||
      prefixMax < 8 ||
      prefixMax > 32
    ) {
      toast.error('邮箱前缀最长长度必须是 8–32 的整数')
      return
    }
    if (permanentPrefixMin > prefixMax || tempPrefixMin > prefixMax) {
      toast.error('前缀最短长度不能大于最长长度')
      return
    }
    if (
      !Number.isInteger(newAccountSendCooldownHours) ||
      newAccountSendCooldownHours < 0 ||
      newAccountSendCooldownHours > 720
    ) {
      toast.error('新账号发信冷却必须是 0–720 的整数小时')
      return
    }

    setSaving(true)
    const payload = {
      name: form.name.trim(),
      description: form.description.trim() || null,
      permanentMailboxLimit: toNumber(form.permanentMailboxLimit, 0),
      tempCreatePerHour: toNumber(form.tempCreatePerHour, 20),
      dailySendLimit: toNumber(form.dailySendLimit, 0),
      permanentPrefixMin,
      tempPrefixMin,
      prefixMax,
      newAccountSendCooldownHours,
      permanentDomainIds:
        form.permanentDomainIds.length > 0 ? form.permanentDomainIds : null,
      tempDomainIds: form.tempDomainIds.length > 0 ? form.tempDomainIds : null,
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
        toast.error(result.error.message)
        return
      }
      toast.success(form.id ? '等级已更新' : '等级已创建')
      onSaved()
    } catch {
      toast.error('保存失败，请检查网络后重试')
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
            title={form.id ? '编辑等级' : '新建等级'}
            description="留空域名 = 不限制该类型邮箱的可用域名"
            icon={RiStarFill}
          />
          <ModalBody className="flex flex-col gap-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="等级名称"
                value={form.name}
                onChange={(value) => patch({ name: value })}
                placeholder="如：基础版 / 专业版"
              />
              <Input
                label="排序（越大等级越高）"
                type="number"
                value={form.sortOrder}
                onChange={(value) => patch({ sortOrder: value })}
              />
            </div>
            <Input
              label="描述"
              value={form.description}
              onChange={(value) => patch({ description: value })}
              placeholder="展示给用户的等级说明（可选）"
            />
            <div className="grid gap-3 sm:grid-cols-3">
              <Input
                label="长期邮箱数量"
                type="number"
                value={form.permanentMailboxLimit}
                onChange={(value) => patch({ permanentMailboxLimit: value })}
              />
              <Input
                label="临时邮箱（每小时）"
                type="number"
                value={form.tempCreatePerHour}
                onChange={(value) => patch({ tempCreatePerHour: value })}
              />
              <Input
                label="每日发件数量"
                type="number"
                value={form.dailySendLimit}
                onChange={(value) => patch({ dailySendLimit: value })}
              />
            </div>

            <div className="flex flex-col gap-3 rounded-xl border border-border-button-default p-3">
              <span className="text-caption-1-semibold text-text-secondary">
                前缀与发信限制
              </span>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Input
                  label="长期邮箱前缀最短"
                  type="number"
                  hint="3–32 位，不能超过最长长度"
                  value={form.permanentPrefixMin}
                  onChange={(value) => patch({ permanentPrefixMin: value })}
                />
                <Input
                  label="临时邮箱前缀最短"
                  type="number"
                  hint="8–32 位，不能超过最长长度"
                  value={form.tempPrefixMin}
                  onChange={(value) => patch({ tempPrefixMin: value })}
                />
                <Input
                  label="邮箱前缀最长"
                  type="number"
                  hint="8–32 位，长期与临时共用"
                  value={form.prefixMax}
                  onChange={(value) => patch({ prefixMax: value })}
                />
                <Input
                  label="新账号发信冷却（小时）"
                  type="number"
                  hint="注册后这段时间内不能发信，管理员除外；0 = 不限制"
                  value={form.newAccountSendCooldownHours}
                  onChange={(value) =>
                    patch({ newAccountSendCooldownHours: value })
                  }
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-caption-1-semibold text-text-secondary">
                长期邮箱可用域名（不选 = 不限）
              </span>
              {form.permanentDomainIdsCorrupted ? (
                <p className="text-caption-1-regular text-text-error-primary">
                  原白名单数据已损坏，当前拒绝全部域名。请重新选择后保存。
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
                临时邮箱可用域名（不选 = 不限）
              </span>
              {form.tempDomainIdsCorrupted ? (
                <p className="text-caption-1-regular text-text-error-primary">
                  原白名单数据已损坏，当前拒绝全部域名。请重新选择后保存。
                </p>
              ) : null}
              <DomainPicker
                options={domainOptions}
                selected={form.tempDomainIds}
                onToggle={(id) => toggleDomain('tempDomainIds', id)}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-button-default px-3 py-2">
              <span className="text-body-regular text-text-primary">
                支持接收附件
              </span>
              <Switch
                isSelected={form.allowAttachments}
                onChange={(value) => patch({ allowAttachments: value })}
              />
            </div>

            <Input
              label="升级引导文案"
              value={form.upgradeHint}
              onChange={(value) => patch({ upgradeHint: value })}
              placeholder="额度用尽时展示，如：联系管理员升级到专业版"
            />

            <div className="flex flex-col gap-2 rounded-xl border border-border-button-default p-3">
              <span className="text-caption-1-semibold text-text-secondary">
                自动升级
              </span>
              <p className="text-caption-1-regular text-text-tertiary">
                用户在该等级停留满 N
                天后自动升到目标等级。计时从进入当前等级那一刻算起
                （注册、管理员改级、升级码兑换都会重置）；留空天数即关闭。
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  label="停留天数（留空 = 关闭）"
                  type="number"
                  value={form.autoUpgradeAfterDays}
                  onChange={(value) => patch({ autoUpgradeAfterDays: value })}
                />
                <Select
                  label="目标等级"
                  placeholder="不自动升级"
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
                  没有排序高于本等级的等级可选；先把目标等级的排序调大，或新建更高等级。
                </p>
              ) : null}
            </div>
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={renderProps.close}>
              取消
            </Button>
            <Button onClick={save} disabled={saving}>
              {saving ? '保存中…' : '保存'}
            </Button>
          </ModalFooter>
        </>
      )}
    </Modal>
  )
}


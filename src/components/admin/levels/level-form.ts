export interface LevelRow {
  id: string
  name: string
  description: string | null
  permanentMailboxLimit: number
  tempCreatePerHour: number
  dailySendLimit: number
  permanentPrefixMin: number
  tempPrefixMin: number
  prefixMax: number
  newAccountSendCooldownHours: number
  permanentDomainIds: string[] | null
  tempDomainIds: string[] | null
  /** 白名单 JSON 损坏：执行侧按「拒绝全部域名」处理，必须重新选择后才能保存 */
  permanentDomainIdsCorrupted: boolean
  tempDomainIdsCorrupted: boolean
  allowAttachments: boolean
  isDefault: boolean
  sortOrder: number
  upgradeHint: string | null
  autoUpgradeLevelId: string | null
  autoUpgradeAfterDays: number | null
  /** 目标等级已不存在时为 null */
  autoUpgradeLevelName: string | null
  userCount: number
}

export interface LevelForm {
  id?: string
  name: string
  description: string
  permanentMailboxLimit: string
  tempCreatePerHour: string
  dailySendLimit: string
  permanentPrefixMin: string
  tempPrefixMin: string
  prefixMax: string
  newAccountSendCooldownHours: string
  permanentDomainIds: string[]
  tempDomainIds: string[]
  /** 存量白名单 JSON 损坏，未重新选择前禁止保存（避免把「拒绝全部」写成「不限制」） */
  permanentDomainIdsCorrupted: boolean
  tempDomainIdsCorrupted: boolean
  allowAttachments: boolean
  sortOrder: string
  upgradeHint: string
  /** 留空 = 不自动升级 */
  autoUpgradeAfterDays: string
  autoUpgradeLevelId: string
}

export function emptyForm(): LevelForm {
  return {
    name: '',
    description: '',
    permanentMailboxLimit: '5',
    tempCreatePerHour: '20',
    dailySendLimit: '5',
    permanentPrefixMin: '3',
    tempPrefixMin: '8',
    prefixMax: '32',
    newAccountSendCooldownHours: '24',
    permanentDomainIds: [],
    tempDomainIds: [],
    permanentDomainIdsCorrupted: false,
    tempDomainIdsCorrupted: false,
    allowAttachments: true,
    sortOrder: '0',
    upgradeHint: '',
    autoUpgradeAfterDays: '',
    autoUpgradeLevelId: '',
  }
}

export function rowToForm(row: LevelRow): LevelForm {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? '',
    permanentMailboxLimit: String(row.permanentMailboxLimit),
    tempCreatePerHour: String(row.tempCreatePerHour),
    dailySendLimit: String(row.dailySendLimit),
    permanentPrefixMin: String(row.permanentPrefixMin),
    tempPrefixMin: String(row.tempPrefixMin),
    prefixMax: String(row.prefixMax),
    newAccountSendCooldownHours: String(row.newAccountSendCooldownHours),
    permanentDomainIds: row.permanentDomainIds ?? [],
    tempDomainIds: row.tempDomainIds ?? [],
    permanentDomainIdsCorrupted: row.permanentDomainIdsCorrupted,
    tempDomainIdsCorrupted: row.tempDomainIdsCorrupted,
    allowAttachments: row.allowAttachments,
    sortOrder: String(row.sortOrder),
    upgradeHint: row.upgradeHint ?? '',
    autoUpgradeAfterDays:
      row.autoUpgradeAfterDays === null ? '' : String(row.autoUpgradeAfterDays),
    autoUpgradeLevelId: row.autoUpgradeLevelId ?? '',
  }
}


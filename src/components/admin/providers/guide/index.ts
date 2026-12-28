import { normalizeLocale } from '#/i18n/config'

import { enGuides } from './content.en'
import { zhCNGuides } from './content.zh-CN'
import { zhTWGuides } from './content.zh-TW'
import type { ProviderGuideMap } from './types'

export function getProviderGuides(locale: string | undefined): ProviderGuideMap {
  const normalized = normalizeLocale(locale)
  if (normalized === 'en') return enGuides
  if (normalized === 'zh-TW') return zhTWGuides
  return zhCNGuides
}

export type {
  GuideBlock,
  GuideSection,
  GuideTokens,
  ProviderGuide,
  ProviderGuideMap,
} from './types'
export { interpolateGuideBlocks } from './types'

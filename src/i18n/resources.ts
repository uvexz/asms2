import { common as enCommon } from './locales/en/common'
import { errors as enErrors } from './locales/en/errors'
import { auth as enAuth } from './locales/en/auth'
import { settings as enSettings } from './locales/en/settings'
import { email as enEmail } from './locales/en/email'
import { telegram as enTelegram } from './locales/en/telegram'
import { admin as enAdmin } from './locales/en/admin'
import { mail as enMail } from './locales/en/mail'
import { developer as enDeveloper } from './locales/en/developer'
import { marketing as enMarketing } from './locales/en/marketing'
import { common as zhCNCommon } from './locales/zh-CN/common'
import { errors as zhCNErrors } from './locales/zh-CN/errors'
import { auth as zhCNAuth } from './locales/zh-CN/auth'
import { settings as zhCNSettings } from './locales/zh-CN/settings'
import { email as zhCNEmail } from './locales/zh-CN/email'
import { telegram as zhCNTelegram } from './locales/zh-CN/telegram'
import { admin as zhCNAAdmin } from './locales/zh-CN/admin'
import { mail as zhCNMail } from './locales/zh-CN/mail'
import { developer as zhCNDDeveloper } from './locales/zh-CN/developer'
import { marketing as zhCNMarketing } from './locales/zh-CN/marketing'
import { common as zhTWCommon } from './locales/zh-TW/common'
import { errors as zhTWErrors } from './locales/zh-TW/errors'
import { auth as zhTWAuth } from './locales/zh-TW/auth'
import { settings as zhTWSettings } from './locales/zh-TW/settings'
import { email as zhTWEmail } from './locales/zh-TW/email'
import { telegram as zhTWTelegram } from './locales/zh-TW/telegram'
import { admin as zhTWAdmin } from './locales/zh-TW/admin'
import { mail as zhTWMail } from './locales/zh-TW/mail'
import { developer as zhTWDeveloper } from './locales/zh-TW/developer'
import { marketing as zhTWMarketing } from './locales/zh-TW/marketing'

export const NAMESPACES = [
  'common',
  'errors',
  'auth',
  'settings',
  'email',
  'telegram',
  'admin',
  'mail',
  'developer',
  'marketing',
] as const

export type Namespace = (typeof NAMESPACES)[number]

export const enResources = {
  common: enCommon,
  errors: enErrors,
  auth: enAuth,
  settings: enSettings,
  email: enEmail,
  telegram: enTelegram,
  admin: enAdmin,
  mail: enMail,
  developer: enDeveloper,
  marketing: enMarketing,
}

export const zhCNResources = {
  common: zhCNCommon,
  errors: zhCNErrors,
  auth: zhCNAuth,
  settings: zhCNSettings,
  email: zhCNEmail,
  telegram: zhCNTelegram,
  admin: zhCNAAdmin,
  mail: zhCNMail,
  developer: zhCNDDeveloper,
  marketing: zhCNMarketing,
}

export const zhTWResources = {
  common: zhTWCommon,
  errors: zhTWErrors,
  auth: zhTWAuth,
  settings: zhTWSettings,
  email: zhTWEmail,
  telegram: zhTWTelegram,
  admin: zhTWAdmin,
  mail: zhTWMail,
  developer: zhTWDeveloper,
  marketing: zhTWMarketing,
}

export const resources = {
  en: enResources,
  'zh-CN': zhCNResources,
  'zh-TW': zhTWResources,
}

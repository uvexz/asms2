import { useTranslation } from 'react-i18next'
import type { TranslationKey } from './types'

/**
 * BoardUI 模板文案的翻译器：`TemplateCopyProvider` 以英文源串为键，
 * 从 `auth.templateCopy` 查当前语言；缺失时原样返回，避免模板失控。
 */
export function useAuthTemplateTranslator(): (text: string) => string {
  const { t } = useTranslation('auth')
  return (text: string) =>
    String(
      t(`templateCopy.${text}` as TranslationKey<'auth'>, {
        defaultValue: text,
      }),
    )
}

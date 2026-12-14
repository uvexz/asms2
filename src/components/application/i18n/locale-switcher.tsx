import { useQueryClient } from '@tanstack/react-query'
import { getRouteApi, useRouter } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { Select, SelectItem } from '#/components/base/select/select'
import {
  LOCALE_LABELS,
  SUPPORTED_LOCALES,
  normalizeLocale,
} from '#/i18n/config'
import { setLocaleCookie } from '#/i18n/client'
import { localeQuery } from '#/lib/api'
import { cx } from '#/utils/cx'

const rootApi = getRouteApi('__root__')

/**
 * 语言切换器。写 cookie + 更新 locale 缓存后让路由失效，
 * 根 loader 以新语言重跑，Provider、<html lang> 与页面标题同步刷新。
 */
export function LocaleSwitcher({
  size = 'sm',
  className,
}: {
  size?: 'sm' | 'md'
  className?: string
}) {
  const { locale } = rootApi.useLoaderData()
  const { t } = useTranslation()
  const router = useRouter()
  const queryClient = useQueryClient()

  function change(next: string) {
    const target = normalizeLocale(next)
    if (target === locale) return
    setLocaleCookie(target)
    queryClient.setQueryData(localeQuery.queryKey, target)
    void router.invalidate()
  }

  return (
    <Select
      aria-label={t('language.label')}
      size={size}
      selectedKey={locale}
      onSelectionChange={(key) => change(String(key))}
      className={cx('w-36', className)}
    >
      {SUPPORTED_LOCALES.map((item) => (
        <SelectItem id={item} key={item}>
          {LOCALE_LABELS[item]}
        </SelectItem>
      ))}
    </Select>
  )
}

import { LocaleSwitcher } from '#/components/application/i18n/locale-switcher'
import { ThemeToggle } from './theme-toggle'

/** 认证页、重置密码页等没有侧栏的页面用它提供主题与语言切换入口 */
export function ThemeCorner() {
  return (
    <div className="fixed end-4 top-4 z-10 flex items-center gap-2">
      <LocaleSwitcher />
      <ThemeToggle appearance="segmented" size="small" />
    </div>
  )
}

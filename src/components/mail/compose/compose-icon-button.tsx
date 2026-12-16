import type { ComponentType } from 'react'

import { Button } from '#/components/base/buttons/button'
import type { ButtonProps } from '#/components/base/buttons/button'
import { cx } from '#/utils/cx'

/** 写信窗口里无底色的图标按钮：头部、底栏与格式工具栏共用。 */
export const composeIconControl = [
  'bg-transparent text-foreground-icon-secondary',
  'transition-colors duration-150 ease',
  'hover:bg-background-secondary-hover hover:text-foreground-icon-primary',
  'active:bg-background-tertiary-default',
  'disabled:bg-transparent disabled:text-foreground-icon-disabled',
  'focus-visible:ring-border-focus-ring',
].join(' ')

type IconComponent = ComponentType<{ className?: string }>

export function ComposeIconButton({
  icon,
  label,
  size = 'small',
  className,
  ...props
}: Omit<
  ButtonProps,
  'variant' | 'iconOnly' | 'leadingIcon' | 'size' | 'children'
> & {
  icon: IconComponent
  label: string
  size?: 'xs' | 'small'
}) {
  return (
    <Button
      {...props}
      variant="ghost"
      size={size}
      iconOnly
      leadingIcon={icon}
      aria-label={label}
      className={cx(composeIconControl, className)}
    />
  )
}

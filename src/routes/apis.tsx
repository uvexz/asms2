import { createFileRoute, redirect } from '@tanstack/react-router'

/**
 * `/apis` 已并入个人设置的「API 访问」分页。
 * 保留该路由只为不让旧书签、外部链接与 Bitwarden 里的地址直接 404。
 */
export const Route = createFileRoute('/apis')({
  beforeLoad: () => {
    throw redirect({ to: '/settings/api', replace: true })
  },
})

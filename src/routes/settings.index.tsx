import { createFileRoute, redirect } from '@tanstack/react-router'

export const Route = createFileRoute('/settings/')({
  // /settings 只是外壳：统一落到个人资料，旧书签与 OAuth 回调带的查询串一并带过去
  beforeLoad: () => {
    throw redirect({ to: '/settings/profile', search: true, replace: true })
  },
})

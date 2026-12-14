import {
  Outlet,
  createFileRoute,
  notFound,
  redirect,
} from '@tanstack/react-router'

import { AdminShell } from '#/components/admin/admin-shell'
import { pageHead } from '#/lib/page-title'

export const Route = createFileRoute('/admin')({
  head: pageHead('admin:nav.title'),
  beforeLoad: ({ context }) => {
    if (!context.session) throw redirect({ to: '/login' })
    if (context.session.role !== 'admin') throw notFound()
    if (
      context.session.emailVerificationRequired &&
      !context.session.emailVerified
    ) {
      throw redirect({ to: '/verify-email' })
    }
  },
  component: AdminLayout,
})

function AdminLayout() {
  return (
    <AdminShell>
      <Outlet />
    </AdminShell>
  )
}

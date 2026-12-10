/**
 * admin 插件权限面的回归测试（审计 P0-1）。
 *
 * `/api/auth/admin/*` 挂在 `src/routes/api/auth/$.ts` 上，HTTP 可达。默认 `adminAc`
 * 权限集包含 `impersonate` / `set-password` / `delete` / `set-email` 等会绕过项目
 * 自建管理守卫的能力，因此本站把角色权限面清零。这里直接对插件自己的
 * `hasPermission` 断言，确保没有哪条权限组合被漏放。
 */
import { describe, expect, it } from 'vitest'

import { NO_ADMIN_API_ROLES } from '#/server/auth/index'

// hasPermission 不在 better-auth 的公开导出里，按文件路径引内部实现
// @ts-expect-error 内部模块，无类型声明
import { hasPermission } from '../../node_modules/better-auth/dist/plugins/admin/has-permission.mjs'

/** admin 插件 routes.mjs 里出现过的全部权限组合 */
const PERMISSIONS: Array<Record<string, string[]>> = [
  { user: ['set-role'] },
  { user: ['get'] },
  { user: ['create'] },
  { user: ['ban'] },
  { user: ['update'] },
  { user: ['set-email'] },
  { user: ['set-phone'] },
  { user: ['list'] },
  { user: ['impersonate'] },
  { user: ['impersonate-admins'] },
  { user: ['delete'] },
  { user: ['set-password'] },
  { session: ['list'] },
  { session: ['revoke'] },
  { session: ['delete'] },
]

const OPTIONS = {
  defaultRole: 'user',
  adminRoles: ['admin'],
  roles: NO_ADMIN_API_ROLES,
}

describe('admin 插件权限面', () => {
  it('任何角色 + 任何权限组合都不放行', () => {
    const leaks: string[] = []
    for (const role of ['admin', 'user', 'superadmin', 'admin,user', '']) {
      for (const permissions of PERMISSIONS) {
        for (const userId of [undefined, 'u1']) {
          if (hasPermission({ userId, role, options: OPTIONS, permissions })) {
            leaks.push(`${role} ${JSON.stringify(permissions)} ${userId}`)
          }
        }
      }
    }
    expect(leaks).toEqual([])
  })

  it('对照：默认 adminAc 会放行其中 14 组（证明收窄真的生效）', async () => {
    const { defaultRoles } = await import('better-auth/plugins/admin/access')
    const allowed = PERMISSIONS.filter((permissions) =>
      hasPermission({
        role: 'admin',
        options: { roles: defaultRoles },
        permissions,
      }),
    )
    expect(allowed).toHaveLength(14)
  })

  it('未配置 adminUserIds，不存在按 userId 直通的旁路', () => {
    expect(OPTIONS).not.toHaveProperty('adminUserIds')
  })
})

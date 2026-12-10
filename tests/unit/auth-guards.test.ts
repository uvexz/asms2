/**
 * 面板守卫的鉴权分支回归测试。
 *
 * 覆盖 AGENTS.md 第 4 节的红线：邮箱验证、封禁、降权、impersonate 会话，
 * 拦截必须发生在服务端（前端 `beforeLoad` 只是体验层）。
 *
 * `getAuth()` 与站点配置被 mock 掉：守卫本身只关心「拿到 session 之后怎么判」。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  session: null as null | {
    user: Record<string, unknown>
    session: Record<string, unknown>
  },
  /** 站点是否开启「必须验证邮箱」 */
  requireVerification: false,
  /** getSession 抛错（模拟 DB 抖动） */
  throwOnGetSession: false,
}))

vi.mock('#/server/auth/index', () => ({
  getAuth: async () => ({
    api: {
      getSession: async () => {
        if (state.throwOnGetSession) throw new Error('db down')
        return state.session
      },
    },
  }),
}))

vi.mock('#/server/settings', () => ({
  isEmailVerificationSatisfied: async (verified: unknown) =>
    verified === true || !state.requireVerification,
}))

vi.mock('@tanstack/react-start/server', () => ({
  getRequestHeader: () => undefined,
  getRequestHeaders: () => new Headers(),
}))

const { getFreshSession, requireAdmin, requireUser, requireVerifiedUser } =
  await import('#/server/auth/guards')

function signedIn(
  user: Record<string, unknown>,
  session: Record<string, unknown> = {},
) {
  state.session = { user, session }
}

const VERIFIED_ADMIN = {
  id: 'u1',
  email: 'a@example.com',
  name: 'a',
  role: 'admin',
  banned: false,
  emailVerified: true,
}

beforeEach(() => {
  state.session = null
  state.requireVerification = false
  state.throwOnGetSession = false
})

describe('requireUser', () => {
  it('未登录 → 401', async () => {
    await expect(requireUser()).rejects.toMatchObject({ status: 401 })
  })

  it('session 读取失败按未登录处理', async () => {
    state.throwOnGetSession = true
    await expect(requireUser()).rejects.toMatchObject({ status: 401 })
  })

  it('封禁 → 403', async () => {
    signedIn({ ...VERIFIED_ADMIN, banned: true })
    await expect(requireUser()).rejects.toMatchObject({ status: 403 })
  })

  it('正常账号通过', async () => {
    signedIn(VERIFIED_ADMIN)
    await expect(requireUser()).resolves.toMatchObject({ id: 'u1' })
  })
})

describe('requireVerifiedUser', () => {
  it('站点要求验证且未验证 → 403', async () => {
    state.requireVerification = true
    signedIn({ ...VERIFIED_ADMIN, emailVerified: false })
    await expect(requireVerifiedUser()).rejects.toMatchObject({ status: 403 })
  })

  it('站点要求验证且已验证 → 通过', async () => {
    state.requireVerification = true
    signedIn(VERIFIED_ADMIN)
    await expect(requireVerifiedUser()).resolves.toMatchObject({ id: 'u1' })
  })

  it('站点不要求验证时未验证也通过', async () => {
    signedIn({ ...VERIFIED_ADMIN, emailVerified: false })
    await expect(requireVerifiedUser()).resolves.toMatchObject({ id: 'u1' })
  })
})

describe('requireAdmin', () => {
  it('未登录 → 401', async () => {
    await expect(requireAdmin()).rejects.toMatchObject({ status: 401 })
  })

  it('封禁的管理员 → 403', async () => {
    signedIn({ ...VERIFIED_ADMIN, banned: true })
    await expect(requireAdmin()).rejects.toMatchObject({ status: 403 })
  })

  it('降权（role 不是 admin）→ 403', async () => {
    signedIn({ ...VERIFIED_ADMIN, role: 'user' })
    await expect(requireAdmin()).rejects.toMatchObject({ status: 403 })
  })

  it('站点要求验证且管理员未验证 → 403（审计 P0-2）', async () => {
    state.requireVerification = true
    signedIn({ ...VERIFIED_ADMIN, emailVerified: false })
    await expect(requireAdmin()).rejects.toMatchObject({ status: 403 })
  })

  it('已验证的管理员通过', async () => {
    state.requireVerification = true
    signedIn(VERIFIED_ADMIN)
    await expect(requireAdmin()).resolves.toMatchObject({ id: 'u1' })
  })
})

describe('impersonate 会话', () => {
  it('getFreshSession 把 impersonatedBy 非空的会话当作未登录（审计 P0-1）', async () => {
    signedIn(VERIFIED_ADMIN, { impersonatedBy: 'u_admin' })
    expect(await getFreshSession()).toBeNull()
  })

  it('impersonate 会话过不了任何一道守卫', async () => {
    signedIn(VERIFIED_ADMIN, { impersonatedBy: 'u_admin' })
    await expect(requireUser()).rejects.toMatchObject({ status: 401 })
    await expect(requireVerifiedUser()).rejects.toMatchObject({ status: 401 })
    await expect(requireAdmin()).rejects.toMatchObject({ status: 401 })
  })

  it('impersonatedBy 为 null / undefined 的正常会话不受影响', async () => {
    signedIn(VERIFIED_ADMIN, { impersonatedBy: null })
    await expect(requireUser()).resolves.toMatchObject({ id: 'u1' })
    signedIn(VERIFIED_ADMIN, {})
    await expect(requireUser()).resolves.toMatchObject({ id: 'u1' })
  })
})

import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'

import { requireVerifiedUser } from '#/server/auth/guards'
import { attempt } from '#/server/errors'
import { redeemUpgradeCode } from '#/server/level-upgrade'
import { getLevelsCache } from '#/server/levels-cache'

/**
 * 用户兑换升级码。
 *
 * 走 requireVerifiedUser：兑换会改变配额与权限，未验证邮箱的账号不应具备该能力。
 */
export const redeemUpgradeCodeFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) =>
    z.object({ code: z.string().min(1).max(64) }).parse(data),
  )
  .handler(async ({ data }) =>
    attempt(async () => {
      const user = await requireVerifiedUser()
      const cache = await getLevelsCache()
      return redeemUpgradeCode({ userId: user.id, code: data.code, cache })
    }),
  )

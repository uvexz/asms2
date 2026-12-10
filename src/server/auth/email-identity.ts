import { sql } from 'drizzle-orm'

import { db } from '#/db/client'
import { user } from '#/db/schema'
import { emailIdentityDomain, emailIdentityKey } from '#/lib/email-identity'

export interface EmailIdentityOwner {
  id: string
  email: string
}

/**
 * 查找与给定地址属于同一账号主体的已有用户（点 / `+` 后缀不计入区分）。
 *
 * 为什么不用「给 user 表加一列归一邮箱 + 唯一索引」：
 *   - 存量行需要回填，而回填得在迁移 SQL 里再实现一遍归一规则，
 *     等于把「哪些字符不参与区分」这条业务策略写成两套实现，容易漂移；
 *   - 加唯一索引时若历史数据里已存在别名账号，迁移会直接失败，
 *     而这恰恰是最需要人工确认的场景。
 * 因此判定统一走 `emailIdentityKey`，库里只按域名做一次精确预筛
 * （域名里的点是真实存在的，不做归一），再在内存里比对 local-part。
 *
 * 代价是同一域名下的用户会被取回内存；注册本身受 IP 限流（每小时 5 次）
 * 且用户表规模远小于邮件表，这个成本可以接受。
 */
export async function findUserByEmailIdentity(
  address: string,
): Promise<EmailIdentityOwner | null> {
  const key = emailIdentityKey(address)
  if (!key) return null

  const domain = emailIdentityDomain(address)
  if (!domain) return null

  // 域名精确匹配（忽略大小写）；instr 取首个 @，合法邮箱只有一个
  const rows = await db
    .select({ id: user.id, email: user.email })
    .from(user)
    .where(
      sql`lower(substr(${user.email}, instr(${user.email}, '@') + 1)) = ${domain}`,
    )

  return rows.find((row) => emailIdentityKey(row.email) === key) ?? null
}

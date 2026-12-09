import { sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'

import { db } from '#/db/client'

/** 正文只索引前 10 万字符，避免超大邮件撑爆索引 */
const MAX_BODY_CHARS = 100_000
/** trigram 分词：少于 3 个字符的查询无法命中，退回 LIKE */
export const FTS_MIN_QUERY_CHARS = 3

export function ftsInsert(params: {
  messageId: string
  userId: string
  subject: string | null
  fromName: string | null
  fromAddress: string
  text: string | null
}) {
  return db.run(sql`
    insert into message_fts (message_id, user_id, subject, sender, body)
    values (${params.messageId}, ${params.userId}, ${params.subject ?? ''},
      ${`${params.fromName ?? ''} ${params.fromAddress}`},
      ${(params.text ?? '').slice(0, MAX_BODY_CHARS)})
  `)
}

export function ftsDelete(messageIds: string[]) {
  return db.run(
    sql`delete from message_fts where message_id in (${sql.join(
      messageIds.map((id) => sql`${id}`),
      sql`, `,
    )})`,
  )
}

/** 把用户输入包成 FTS5 短语，内部双引号转义，杜绝 MATCH 语法注入 */
export function ftsPhrase(q: string): string {
  return `"${q.replace(/"/g, '""')}"`
}

/** 返回 message.id IN (...) 子查询；查询太短时返回 null */
export function ftsMatchIds(userId: string, q: string): SQL | null {
  if ([...q].length < FTS_MIN_QUERY_CHARS) return null
  return sql`(select message_id from message_fts where message_fts match ${ftsPhrase(q)} and user_id = ${userId})`
}

/** 兜底：清理正文已不存在的索引行（外键级联、手工删库等路径） */
export function ftsPurgeOrphans() {
  return db.run(sql`
    delete from message_fts where rowid in (
      select f.rowid from message_fts f
      where not exists (select 1 from message m where m.id = f.message_id)
      limit 2000
    )
  `)
}

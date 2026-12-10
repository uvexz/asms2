/**
 * 邮箱「身份」归一：判断两个地址是否指向同一个账号主体。
 *
 * 主流邮箱（Gmail / Outlook / Proton 等）在投递时忽略 local-part 里的点，
 * 并把 `+` 之后的部分当作子地址标签，因此下面四个地址收到的是同一封信：
 *
 *   username@example.com
 *   user.name@example.com
 *   user.name+news@example.com
 *   username+news@example.com
 *
 * 注册去重必须按这个口径比较，否则同一主体可以无限注册账号。
 *
 * 边界：这是**身份口径**，不是投递口径。数据库仍保存用户输入的原始地址
 * （登录、收件、发信都按原样走），归一值只用于冲突判定。RFC 5321 里点是有
 * 意义的，因此这是一条业务策略而不是协议规则，只作用于本站的账号去重。
 *
 * 纯函数，不依赖 db / 请求上下文：服务端注册钩子与测试共用同一份规则。
 */

/** 归一后的身份键，形如 `username@example.com` */
export function emailIdentityKey(address: string): string | null {
  const value = address.trim().toLowerCase()
  if (!value) return null

  const at = value.lastIndexOf('@')
  // 缺少 local-part 或域名（含 `@x.com` 这种）无法判定身份，交给下游格式校验
  if (at <= 0 || at === value.length - 1) return null

  const domain = value.slice(at + 1)
  const local = value.slice(0, at)

  // `+` 之后是子地址标签：`user+news` 与 `user` 同一个人
  const plus = local.indexOf('+')
  const base = plus >= 0 ? local.slice(0, plus) : local
  // 点不参与区分：`user.name` 与 `username` 同一个人
  const stripped = base.replace(/\./g, '')

  // 剥完为空（`+tag@x.com`、`.@x.com`）：不是可注册地址，不做归一，
  // 让调用方按「无法判定」跳过，而不是把所有空 local-part 判成同一个账号
  if (!stripped) return null

  return `${stripped}@${domain}`
}

/**
 * 两个地址是否属于同一账号主体。
 *
 * 任一地址无法归一（格式不合法）时返回 false —— 去重是附加约束，
 * 不应该在格式非法时抢先给出「邮箱已存在」这种误导性结论。
 */
export function isSameEmailIdentity(a: string, b: string): boolean {
  const left = emailIdentityKey(a)
  if (!left) return false
  return left === emailIdentityKey(b)
}

/** 归一后的域名部分；无法归一返回 null。用于按域名预筛候选用户 */
export function emailIdentityDomain(address: string): string | null {
  const key = emailIdentityKey(address)
  if (!key) return null
  return key.slice(key.indexOf('@') + 1)
}

/**
 * 别名冲突时对外的统一文案。
 *
 * 明确点出「点和 + 后缀不参与区分」，否则用户会认为自己的地址明明是新的却被拒绝。
 */
export function emailIdentityConflictMessage(): string {
  return '该邮箱已被注册：邮箱地址中的「.」与「+」后缀不参与区分，user.name+tag@example.com 与 username@example.com 视为同一个邮箱。请直接登录或更换邮箱'
}

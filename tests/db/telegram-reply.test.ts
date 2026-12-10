import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { createFakeProvider } from '../setup/fake-provider'
import type * as Providers from '#/server/providers'
import type * as Settings from '#/server/settings'
import type * as TgApi from '#/server/telegram/api'
import {
  TEST_DOMAIN,
  TEST_PROVIDER,
  TEST_USER,
  client,
  insertFixture,
  setupTestDb,
  truncate,
} from '../setup/db'

const state = vi.hoisted(() => ({
  fake: null as ReturnType<typeof createFakeProvider> | null,
  allowTempSend: true,
  tgId: 1000,
}))

vi.mock('#/server/providers', async (importOriginal) => {
  const actual = await importOriginal<typeof Providers>()
  return { ...actual, getProvider: () => state.fake!.provider }
})

vi.mock('#/server/settings', async (importOriginal) => {
  const actual = await importOriginal<typeof Settings>()
  return {
    ...actual,
    getSiteSettings: async () => ({
      ...(await actual.getSiteSettings()),
      allowTempSend: state.allowTempSend,
      newAccountSendCooldownHours: 0,
    }),
    isEmailVerificationSatisfied: async () => true,
  }
})

const tg = vi.hoisted(() => ({ sendMessage: vi.fn() }))
vi.mock('#/server/telegram/api', async (importOriginal) => {
  const actual = await importOriginal<typeof TgApi>()
  return {
    ...actual,
    sendMessage: tg.sendMessage,
    editMessageText: vi.fn(async () => true),
    answerCallbackQuery: vi.fn(async () => true),
  }
})

vi.mock('#/server/telegram/config', () => ({
  getTelegramRuntime: async () => ({
    row: {},
    token: 'tok',
    webhookSecret: '',
    botUsername: 'bot',
  }),
  recordTelegramError: async () => undefined,
}))

const { handleTelegramUpdate } = await import('#/server/telegram/update')
const { notifyInboundMessage } = await import('#/server/telegram/notify')
const { encryptSecret } = await import('#/server/crypto/secret-box')
const { getLevelsCache } = await import('#/server/levels')

const CHAT = '777'
const OTHER_USER = 'u_other'
const PERM = 'mb_tg_perm'
const TEMP = 'mb_tg_temp'
const OTHER_BOX = 'mb_tg_other'

async function addInbound(id: string, mailboxId: string, userId = TEST_USER) {
  await insertFixture('message', {
    id,
    user_id: userId,
    mailbox_id: mailboxId,
    direction: 'inbound',
    folder: 'inbox',
    provider_config_id: TEST_PROVIDER,
    internet_message_id: `<${id}@remote.test>`,
    from_address: 'alice@remote.test',
    to_json: '[]',
    reply_to_json: JSON.stringify(['replies@remote.test']),
    subject: 'Hello',
    status: 'received',
  })
}

async function addPush(
  tgMessageId: number,
  messageId: string,
  userId = TEST_USER,
) {
  await client.execute({
    sql: 'INSERT INTO telegram_push (chat_id, tg_message_id, message_id, user_id) VALUES (?, ?, ?, ?)',
    args: [CHAT, tgMessageId, messageId, userId],
  })
}

let updateId = 1
function replyUpdate(toTgId: number, text: string | undefined, msgId: number) {
  return {
    update_id: updateId++,
    message: {
      message_id: msgId,
      date: 0,
      text,
      chat: { id: Number(CHAT), type: 'private' as const },
      from: { id: 1, is_bot: false, first_name: 'u' },
      reply_to_message: {
        message_id: toTgId,
        date: 0,
        chat: { id: Number(CHAT), type: 'private' as const },
      },
    },
  }
}

function lastTgText(): string {
  const calls = tg.sendMessage.mock.calls
  return String((calls.at(-1)?.[1] as { text: string }).text)
}

beforeAll(async () => {
  await setupTestDb()
  await client.execute({
    sql: "UPDATE provider_config SET status = 'active', api_key_enc = ? WHERE id = ?",
    args: [encryptSecret('fake_key'), TEST_PROVIDER],
  })
  await client.execute({
    sql: "UPDATE domain SET status = 'verified', sending_enabled = 1, receiving_enabled = 1 WHERE id = ?",
    args: [TEST_DOMAIN],
  })
  await client.execute("UPDATE user SET email_verified = 1, role = 'admin'")
  await insertFixture('user', {
    id: OTHER_USER,
    email: 'o@example.com',
    name: 'o',
  })
  for (const [id, user, local, kind] of [
    [PERM, TEST_USER, 'perm', 'permanent'],
    [TEMP, TEST_USER, 'tmpbox', 'temp'],
    [OTHER_BOX, OTHER_USER, 'other', 'permanent'],
  ]) {
    await client.execute({
      sql: `INSERT INTO mailbox (id, user_id, domain_id, local_part, address, kind, status)
            VALUES (?, ?, ?, ?, ?, ?, 'active')`,
      args: [id, user, TEST_DOMAIN, local, `${local}@t.local`, kind],
    })
  }
  await insertFixture('telegram_link', {
    id: 'tl_1',
    user_id: TEST_USER,
    chat_id: CHAT,
  })
  await addInbound('m_perm', PERM)
  await addInbound('m_temp', TEMP)
  await addInbound('m_other', OTHER_BOX, OTHER_USER)
})

beforeEach(async () => {
  state.fake = createFakeProvider()
  state.allowTempSend = true
  tg.sendMessage.mockReset()
  tg.sendMessage.mockImplementation(async () => ({
    message_id: (state.tgId += 1),
    date: 0,
    chat: { id: Number(CHAT), type: 'private' },
  }))
  await truncate('telegram_push', 'outbound_request', 'daily_usage')
  await client.execute("DELETE FROM message WHERE direction = 'outbound'")
  // 等级相关的用例会临时改 level_id，每个用例前复位
  await client.execute({
    sql: 'UPDATE user SET level_id = NULL, send_limit = NULL WHERE id = ?',
    args: [TEST_USER],
  })
  await client.execute("DELETE FROM user_level WHERE id <> 'default'")
  await getLevelsCache(true)
})

describe('Telegram 回复邮件', () => {
  it('推送时记录映射并带回复提示', async () => {
    await notifyInboundMessage('m_perm')
    expect(lastTgText()).toContain('回复')
    const r = await client.execute('SELECT message_id FROM telegram_push')
    expect(r.rows.map((x) => x.message_id)).toEqual(['m_perm'])
  })

  it('回复推送只发一次，收件人/主题/In-Reply-To 正确', async () => {
    await addPush(50, 'm_perm')
    const update = replyUpdate(50, '谢谢，收到', 9001)
    await handleTelegramUpdate(update)
    expect(state.fake!.send).toHaveBeenCalledTimes(1)
    const sent = state.fake!.send.mock.calls[0][0] as unknown as Record<
      string,
      unknown
    >
    expect(JSON.stringify(sent.to)).toContain('replies@remote.test')
    expect(sent.subject).toBe('Re: Hello')
    expect(JSON.stringify(sent.headers)).toContain('<m_perm@remote.test>')
    expect(lastTgText()).toContain('回信已发送')

    // 同一 update 重推：update 去重直接跳过
    await handleTelegramUpdate(update)
    // 不同 update_id 但同一条 TG 消息：幂等键防重发
    await handleTelegramUpdate({ ...update, update_id: updateId++ })
    expect(state.fake!.send).toHaveBeenCalledTimes(1)
  })

  it('回复未记录的消息给出提示且不发信', async () => {
    await handleTelegramUpdate(replyUpdate(4242, 'hi', 9002))
    expect(state.fake!.send).not.toHaveBeenCalled()
    expect(lastTgText()).toContain('只能回复机器人推送')
  })

  it('非文字回复被拒绝', async () => {
    await addPush(51, 'm_perm')
    await handleTelegramUpdate(replyUpdate(51, undefined, 9003))
    expect(state.fake!.send).not.toHaveBeenCalled()
    expect(lastTgText()).toContain('只支持文字')
  })

  it('他人的邮件被拒绝', async () => {
    await addPush(52, 'm_other', OTHER_USER)
    await handleTelegramUpdate(replyUpdate(52, 'hi', 9004))
    expect(state.fake!.send).not.toHaveBeenCalled()
    expect(lastTgText()).toContain('找不到可回复的原邮件')
  })

  it('allowTempSend 关闭时临时邮箱不能回信', async () => {
    state.allowTempSend = false
    await addPush(53, 'm_temp')
    await handleTelegramUpdate(replyUpdate(53, 'hi', 9005))
    expect(state.fake!.send).not.toHaveBeenCalled()
    expect(lastTgText()).toContain('临时邮箱不支持发信')
  })

  it('回信额度按用户实际等级解析，不回落默认等级', async () => {
    // 默认等级 5 封/天；给用户挂一个 0 封/天的等级，回信必须被拒绝
    await insertFixture('user_level', {
      id: 'lv_zero',
      name: '零额度等级',
      daily_send_limit: 0,
    })
    await client.execute({
      sql: 'UPDATE user SET level_id = ? WHERE id = ?',
      args: ['lv_zero', TEST_USER],
    })
    await getLevelsCache(true)

    await addPush(54, 'm_perm')
    await handleTelegramUpdate(replyUpdate(54, 'hi', 9006))
    expect(state.fake!.send).not.toHaveBeenCalled()
    expect(lastTgText()).toContain('额度')
  })
})

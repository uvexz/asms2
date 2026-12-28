import { describe, expect, it } from 'vitest'

import {
  AGENT_LOCAL_PART_MIN_LENGTH,
  validateLocalPart,
} from '#/server/mail/address'
import type { SiteSettings } from '#/server/settings'
import {
  assertApiKeyCanCreateMailbox,
  assertApiKeyMailboxScope,
} from '#/server/auth/api-key'
import { buildAgentPrompt } from '#/lib/agent-prompt'
import { assertAgentSendChannel } from '#/server/mail/send'
import {
  apiCreateMailboxSchema,
  apiMessagesQuerySchema,
  apiUpdateMessageSchema,
} from '#/server/mail/validation'

const settings = { reservedWordsJson: null } as unknown as SiteSettings
const agentOpts = { minLength: AGENT_LOCAL_PART_MIN_LENGTH }

describe('Agent 邮箱前缀校验', () => {
  it('接受 agent- 后接 1–26 位小写字母数字，并统一小写', () => {
    expect(validateLocalPart('agent-a', 'agent', settings, agentOpts)).toBe(
      'agent-a',
    )
    expect(
      validateLocalPart('  AGENT-AbC123 ', 'agent', settings, agentOpts),
    ).toBe('agent-abc123')
    const maxSuffix = 'a'.repeat(26)
    expect(
      validateLocalPart(`agent-${maxSuffix}`, 'agent', settings, agentOpts),
    ).toHaveLength(32)
  })

  it('拒绝缺少 agent- 前缀、后缀带连字符/下划线或超长', () => {
    const bad = [
      'agent-',
      'agent-',
      'agent-x'.repeat(6), // 36 chars > 32
      `agent-${'a'.repeat(27)}`, // 33 chars
      'agent-a-b',
      'agent_a',
      'myagent-abc',
      'abc123',
      'AGENT-.',
      `agent-${'x'.repeat(64)}`,
    ]
    for (const value of bad) {
      expect(() =>
        validateLocalPart(value, 'agent', settings, agentOpts),
      ).toThrowError(expect.objectContaining({ code: 'validation_failed' }))
    }
  })

  it('管理员配置的保留字对 Agent 前缀同样生效（allowReserved 除外）', () => {
    const customSettings = {
      reservedWordsJson: '["agent-bot"]',
    } as unknown as SiteSettings
    expect(() =>
      validateLocalPart('agent-bot', 'agent', customSettings, agentOpts),
    ).toThrowError(expect.objectContaining({ code: 'validation_failed' }))
    expect(
      validateLocalPart('agent-bot', 'agent', customSettings, {
        ...agentOpts,
        allowReserved: true,
      }),
    ).toBe('agent-bot')
  })
})

describe('API Key 作用域守卫', () => {
  it('Agent 专用 Key 只能访问 Agent 邮箱', () => {
    const auth = { scope: 'agent' as const, mailboxId: undefined }
    expect(() =>
      assertApiKeyMailboxScope(auth, { id: 'm1', kind: 'agent' }),
    ).not.toThrow()
    for (const kind of ['permanent', 'temp']) {
      expect(() =>
        assertApiKeyMailboxScope(auth, { id: 'm2', kind }),
      ).toThrowError(
        expect.objectContaining({ code: 'forbidden', status: 403 }),
      )
    }
  })

  it('Agent 专用 Key 只能创建 Agent 邮箱', () => {
    const auth = { scope: 'agent' as const, mailboxId: undefined }
    expect(() => assertApiKeyCanCreateMailbox(auth, 'agent')).not.toThrow()
    expect(() => assertApiKeyCanCreateMailbox(auth, 'permanent')).toThrowError(
      expect.objectContaining({ code: 'forbidden', status: 403 }),
    )
    expect(() => assertApiKeyCanCreateMailbox(auth, 'temp')).toThrowError(
      expect.objectContaining({ code: 'forbidden', status: 403 }),
    )
  })

  it('绑定单邮箱的 Key 不能新建邮箱，也不能访问其他邮箱', () => {
    const auth = { scope: 'full' as const, mailboxId: 'bound' }
    expect(() => assertApiKeyCanCreateMailbox(auth, 'agent')).toThrowError(
      expect.objectContaining({ code: 'forbidden' }),
    )
    expect(() =>
      assertApiKeyMailboxScope(auth, { id: 'other', kind: 'agent' }),
    ).toThrowError(expect.objectContaining({ code: 'forbidden' }))
    expect(() =>
      assertApiKeyMailboxScope(auth, { id: 'bound', kind: 'permanent' }),
    ).not.toThrow()
  })

  it('普通全权限 Key 不限制邮箱类型', () => {
    const auth = { scope: 'full' as const, mailboxId: undefined }
    for (const kind of ['permanent', 'temp', 'agent']) {
      expect(() =>
        assertApiKeyMailboxScope(auth, { id: 'x', kind }),
      ).not.toThrow()
      expect(() =>
        assertApiKeyCanCreateMailbox(auth, kind as 'agent'),
      ).not.toThrow()
    }
  })
})

describe('Agent 邮箱发件通道限制', () => {
  it('仅 channel=api 可发 Agent 邮箱，面板/Telegram 与缺省值均拒绝 403', () => {
    expect(() => assertAgentSendChannel('agent', 'api')).not.toThrow()
    for (const ch of [undefined, 'panel', 'telegram'] as const) {
      expect(() => assertAgentSendChannel('agent', ch)).toThrowError(
        expect.objectContaining({
          code: 'forbidden',
          status: 403,
          message: 'Agent 邮箱仅支持通过 API 发信',
        }),
      )
    }
  })

  it('主邮箱与别名邮箱不受 channel 参数影响', () => {
    for (const kind of ['permanent', 'temp']) {
      expect(() => assertAgentSendChannel(kind)).not.toThrow()
      expect(() => assertAgentSendChannel(kind, 'panel')).not.toThrow()
      expect(() => assertAgentSendChannel(kind, 'api')).not.toThrow()
    }
  })
})

describe('Agent Prompt 生成', () => {
  it('内嵌真实 Key 并包含完整工作流端点', () => {
    const text = buildAgentPrompt({
      baseUrl: 'https://mail.example.com/',
      apiKey: 'asms_secret_key',
    })
    expect(text).toContain('export ASMS_BASE_URL="https://mail.example.com"')
    expect(text).toContain('export ASMS_API_KEY="asms_secret_key"')
    expect(text).toContain('/api/v1/domains?kind=agent')
    expect(text).toContain('/api/v1/mailboxes')
    expect(text).toContain('/api/v1/messages?mailboxId=')
    expect(text).toContain('after=')
    expect(text).toContain('PATCH')
    expect(text).toContain('DELETE')
    expect(text).toContain('inReplyTo')
    expect(text).toContain('/api/attachments/')
    expect(text).toContain('idempotencyKey')
    expect(text).toContain('untrusted external data')
  })

  it('未传 Key 时使用占位符模板且不残留真实 Key', () => {
    const text = buildAgentPrompt({ baseUrl: '' })
    expect(text).toContain('<PASTE_YOUR_AGENT_API_KEY>')
    expect(text).toContain('https://mail.example.com')
  })
})

describe('Agent 相关 API 入参 Schema', () => {
  it('kind=agent 时 localPart 可省略；其他类型必填 localPart', () => {
    expect(apiCreateMailboxSchema.parse({ kind: 'agent' }).kind).toBe('agent')
    expect(
      apiCreateMailboxSchema.safeParse({ kind: 'permanent' }).success,
    ).toBe(false)
    expect(
      apiCreateMailboxSchema.safeParse({
        kind: 'permanent',
        localPart: 'abc',
        domain: 'mail.example.com',
      }).success,
    ).toBe(false)
  })

  it('PATCH 邮件入参与 after 查询参数校验', () => {
    expect(apiUpdateMessageSchema.parse({ id: 'm1', isRead: true })).toEqual({
      id: 'm1',
      isRead: true,
    })
    expect(apiUpdateMessageSchema.safeParse({ id: 'm1' }).success).toBe(false)
    expect(apiMessagesQuerySchema.parse({ after: '1795012419000' }).after).toBe(
      1795012419000,
    )
    expect(apiMessagesQuerySchema.safeParse({ after: '-1' }).success).toBe(
      false,
    )
  })
})

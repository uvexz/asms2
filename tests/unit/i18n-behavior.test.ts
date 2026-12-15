import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  isLocale,
  localeFromAcceptLanguage,
  normalizeLocale,
} from '#/i18n/config'
import { getI18n, translateForLocale } from '#/i18n'
import { renderInboundNotification } from '#/server/telegram/format'

const { sendSystemMail } = vi.hoisted(() => ({
  sendSystemMail: vi.fn(),
}))

vi.mock('#/server/mail/system', () => ({ sendSystemMail }))

const { sendPasswordResetEmail, sendVerificationEmail } =
  await import('#/server/auth/mailer')

describe('locale 归一与 Accept-Language 解析', () => {
  it('normalizeLocale 区分简繁并忽略大小写/下划线', () => {
    expect(normalizeLocale('zh-TW')).toBe('zh-TW')
    expect(normalizeLocale('zh_HK')).toBe('zh-TW')
    expect(normalizeLocale('zh-Hant-CN')).toBe('zh-TW')
    expect(normalizeLocale('zh-MO')).toBe('zh-TW')
    expect(normalizeLocale('zh-CN')).toBe('zh-CN')
    expect(normalizeLocale('zh-Hans')).toBe('zh-CN')
    expect(normalizeLocale('zh')).toBe('zh-CN')
    expect(normalizeLocale('en-GB')).toBe('en')
    expect(normalizeLocale('fr-FR')).toBe('zh-CN')
    expect(normalizeLocale('')).toBe('zh-CN')
    expect(normalizeLocale(null)).toBe('zh-CN')
  })

  it('isLocale 只接受三种受支持语言', () => {
    expect(isLocale('en')).toBe(true)
    expect(isLocale('zh-CN')).toBe(true)
    expect(isLocale('zh-TW')).toBe(true)
    expect(isLocale('zh')).toBe(false)
    expect(isLocale(undefined)).toBe(false)
  })

  it('localeFromAcceptLanguage 按 q 值取最高优先级的可识别语言', () => {
    expect(localeFromAcceptLanguage('en-US,en;q=0.9,zh-CN;q=0.8')).toBe('en')
    expect(localeFromAcceptLanguage('zh-TW;q=0.9,en;q=0.8')).toBe('zh-TW')
    expect(localeFromAcceptLanguage('fr-FR,de;q=0.9,*;q=0.1')).toBe('zh-CN')
    expect(localeFromAcceptLanguage('de;q=1,zh-CN;q=0.5')).toBe('zh-CN')
    expect(localeFromAcceptLanguage('')).toBe('zh-CN')
    expect(localeFromAcceptLanguage(undefined)).toBe('zh-CN')
  })
})

describe('i18n 实例', () => {
  it('同一 language 复用实例，不同 language 互不影响', () => {
    const en = getI18n('en')
    const zhCN = getI18n('zh-CN')
    expect(getI18n('en')).toBe(en)
    expect(en).not.toBe(zhCN)
    expect(en.t('mail:retained')).toBe('Kept permanently')
    expect(zhCN.t('mail:retained')).toBe('已永久保留')
    expect(getI18n('zh-TW').t('mail:retained')).toBe('已永久保留')
    expect(en.t('mail:retained')).toBe('Kept permanently')
  })

  it('translateForLocale 会归一化语言标签，缺失 key 回退为 key 本身', () => {
    expect(translateForLocale('en-US', 'mail:retained')).toBe(
      'Kept permanently',
    )
    expect(translateForLocale('zh-Hant', 'mail:retained')).toBe('已永久保留')
    expect(translateForLocale('zz', 'mail:retained')).toBe('已永久保留')
    expect(translateForLocale('en', 'common:definitely.missing.key')).toBe(
      'definitely.missing.key',
    )
  })
})

describe('系统邮件与 Telegram 文案跟随 locale', () => {
  beforeEach(() => {
    sendSystemMail.mockReset()
    sendSystemMail.mockResolvedValue(undefined)
  })

  it('验证邮件按语言输出主题、正文与按钮', async () => {
    await sendVerificationEmail({
      siteName: 'Acme',
      to: 'user@example.com',
      url: 'https://mail.example.com/verify?token=abc',
      locale: 'en',
    })
    await sendVerificationEmail({
      siteName: 'Acme',
      to: 'user@example.com',
      url: 'https://mail.example.com/verify?token=abc',
      locale: 'zh-CN',
    })

    const [en, zh] = sendSystemMail.mock.calls.map(([input]) => input)
    expect(en.subject).toBe('Verify your email · Acme')
    expect(en.text).toContain('https://mail.example.com/verify?token=abc')
    expect(en.html).toContain('Verify email')
    expect(zh.subject).toBe('验证你的邮箱 · Acme')
    expect(zh.html).toContain('验证邮箱')
    expect(zh.text).not.toBe(en.text)
    expect(zh.to).toBe('user@example.com')
  })

  it('找回密码邮件按语言输出', async () => {
    await sendPasswordResetEmail({
      siteName: 'Acme',
      to: 'user@example.com',
      url: 'https://mail.example.com/reset?token=abc',
      locale: 'zh-TW',
    })
    const [input] = sendSystemMail.mock.calls.map(([item]) => item)
    expect(input.subject).toBe('重設密碼 · Acme')
    expect(input.html).toContain('https://mail.example.com/reset?token=abc')
  })

  it('Telegram 入站通知使用当前语言的标签与分隔符', () => {
    const base = {
      kind: 'permanent' as const,
      mailboxAddress: 'me@example.com',
      fromName: null,
      fromAddress: 'sender@example.com',
      subject: 'Hello',
      snippet: 'Body text',
      receivedAt: Date.UTC(2026, 11, 15, 10, 0, 0),
      timezone: 'UTC',
      code: null,
    }
    const en = renderInboundNotification({ ...base, locale: 'en' })
    const zh = renderInboundNotification({ ...base, locale: 'zh-CN' })

    expect(en).toContain('To: <code>me@example.com</code>')
    expect(en).toContain('Subject: Hello')
    expect(en).not.toContain('：')
    expect(zh).toContain('收件：<code>me@example.com</code>')
  })
})

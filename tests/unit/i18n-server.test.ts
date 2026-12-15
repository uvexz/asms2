import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getCookie: vi.fn(),
  getRequestHeaders: vi.fn(),
}))

vi.mock('@tanstack/react-start/server', () => ({
  getCookie: mocks.getCookie,
  getRequestHeaders: mocks.getRequestHeaders,
}))

const { getServerLocale, getServerT } = await import('#/i18n/server')

beforeEach(() => {
  mocks.getCookie.mockReset()
  mocks.getRequestHeaders.mockReset()
  mocks.getCookie.mockReturnValue(undefined)
  mocks.getRequestHeaders.mockReturnValue(new Headers())
})

describe('getServerLocale', () => {
  it('cookie 优先于 Accept-Language', () => {
    mocks.getCookie.mockReturnValue('en')
    mocks.getRequestHeaders.mockReturnValue(
      new Headers({ 'accept-language': 'zh-TW,zh;q=0.9' }),
    )
    expect(getServerLocale()).toBe('en')
  })

  it('没有 cookie 时按 Accept-Language 解析', () => {
    mocks.getRequestHeaders.mockReturnValue(
      new Headers({ 'accept-language': 'zh-TW,zh;q=0.9,en;q=0.8' }),
    )
    expect(getServerLocale()).toBe('zh-TW')
  })

  it('没有 cookie 和请求头时回退默认语言，非法 cookie 也回退默认语言', () => {
    expect(getServerLocale()).toBe('zh-CN')
    mocks.getCookie.mockReturnValue('fr-FR')
    expect(getServerLocale()).toBe('zh-CN')
  })

  it('拿不到请求上下文时回退默认语言', () => {
    mocks.getCookie.mockImplementation(() => {
      throw new Error('no request context')
    })
    expect(getServerLocale()).toBe('zh-CN')
  })
})

describe('getServerT', () => {
  it('按传入语言渲染服务端文案', () => {
    const en = getServerT('en')
    const zh = getServerT('zh-CN')
    expect(en('email:verification.subject', { site: 'Acme' })).toBe(
      'Verify your email · Acme',
    )
    expect(zh('email:verification.subject', { site: 'Acme' })).toBe(
      '验证你的邮箱 · Acme',
    )
  })
})

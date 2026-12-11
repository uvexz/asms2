import { describe, expect, it } from 'vitest'

import { pageHead, pageTitle, siteNameFromMatches } from '#/lib/page-title'

const matches = [
  { routeId: '__root__', loaderData: { site: { siteName: '邮件站' } } },
  { routeId: '/login' },
]

describe('siteNameFromMatches', () => {
  it('取根匹配的站点名', () => {
    expect(siteNameFromMatches(matches)).toBe('邮件站')
  })

  it('没有根匹配时退回默认站点名', () => {
    expect(siteNameFromMatches([])).toBe('asms2')
    expect(siteNameFromMatches([{ routeId: '/login' }])).toBe('asms2')
    expect(
      siteNameFromMatches([
        { routeId: '__root__', loaderData: { site: { siteName: '  ' } } },
      ]),
    ).toBe('asms2')
  })
})

describe('pageTitle', () => {
  it('页面名后追加站点名', () => {
    expect(pageTitle('登录', matches)).toBe('登录 · 邮件站')
    expect(pageTitle('管理概览 · 管理后台', matches)).toBe(
      '管理概览 · 管理后台 · 邮件站',
    )
  })

  it('重复调用不叠加站点名', () => {
    const once = pageTitle('登录', matches)
    expect(pageTitle(once, matches)).toBe(once)
  })

  it('空页面名只显示站点名', () => {
    expect(pageTitle('  ', matches)).toBe('邮件站')
  })
})

describe('pageHead', () => {
  it('生成带站点名的 head meta', () => {
    expect(pageHead('登录')({ matches })).toEqual({
      meta: [{ title: '登录 · 邮件站' }],
    })
  })
})

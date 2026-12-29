import { describe, expect, it } from 'vitest'

import { buildSrcDoc } from '#/lib/email-document'
import { parseMailtoHref, rewriteMailtoLinksInHtml } from '#/lib/mailto'

describe('parseMailtoHref', () => {
  it('parses single and multiple path recipients', () => {
    expect(parseMailtoHref('mailto:a@b.com')).toEqual({ to: 'a@b.com' })
    expect(parseMailtoHref('mailto:a@b.com,c@d.com')).toEqual({
      to: 'a@b.com, c@d.com',
    })
  })

  it('merges path recipients with to/cc/bcc headers and dedupes case-insensitively', () => {
    const result = parseMailtoHref(
      'mailto:a@b.com?TO=A%40b.com%2C%20e@f.com&cc=c@d.com&CC=e%40f.com&bcc=d@e.com',
    )
    expect(result).toEqual({
      to: 'a@b.com, e@f.com',
      cc: 'c@d.com, e@f.com',
      bcc: 'd@e.com',
    })
  })

  it('keeps quoted display names with commas intact and preserves + tags', () => {
    const result = parseMailtoHref(
      'mailto:%22Doe%2C%20John%22%20%3Cjohn%2Btag%40example.com%3E',
    )
    expect(result?.to).toBe('"Doe, John" <john+tag@example.com>')
  })

  it('decodes subject and body, normalizing CRLF and stripping header injection', () => {
    const result = parseMailtoHref(
      'mailto:x@y.com?subject=' +
        encodeURIComponent('你好\r\nBcc: evil@x.com') +
        '&body=' +
        encodeURIComponent('第一行\r\n第二行\x00\x07'),
    )
    expect(result?.subject).toBe('你好 Bcc: evil@x.com')
    expect(result?.text).toBe('第一行\n第二行')
  })

  it('survives malformed percent-encoding', () => {
    expect(parseMailtoHref('mailto:100%bad@example.com')).toEqual({
      to: '100%bad@example.com',
    })
  })

  it('caps subject length at 200 chars', () => {
    const result = parseMailtoHref('mailto:a@b.com?subject=' + 'x'.repeat(500))
    expect(result?.subject).toHaveLength(200)
  })

  it('returns null for non-mailto or empty mailto URIs', () => {
    expect(parseMailtoHref('https://example.com')).toBeNull()
    expect(parseMailtoHref('mailto:')).toBeNull()
    expect(parseMailtoHref('mailto:?attachment=foo.pdf')).toBeNull()
  })
})

describe('rewriteMailtoLinksInHtml', () => {
  it('rewrites only mailto anchors and preserves target and rel', () => {
    const html =
      '<p>联系 <a href="mailto:foo@bar.com?subject=Hi&amp;body=Hello%20there" target="_blank" rel="noopener noreferrer nofollow">Foo</a></p>' +
      '<a href="https://example.com/?a=1&amp;b=2" target="_blank">外链</a>' +
      '<span>mailto:not-a-link@x.com</span>'
    const out = rewriteMailtoLinksInHtml(html)

    expect(out).toContain('mailto:not-a-link@x.com</span>')
    expect(out).toContain(
      '<a href="https://example.com/?a=1&amp;b=2" target="_blank">外链</a>',
    )

    const match = out.match(
      /<a href="([^"]+)" target="_blank" rel="noopener noreferrer nofollow">Foo<\/a>/,
    )
    expect(match).not.toBeNull()
    const bridgeUrl = match![1].replace(/&amp;/g, '&')
    expect(bridgeUrl.startsWith('/mailto-bridge.html?')).toBe(true)
    const params = new URLSearchParams(bridgeUrl.split('?')[1])
    expect(params.get('to')).toBe('foo@bar.com')
    expect(params.get('subject')).toBe('Hi')
    expect(params.get('text')).toBe('Hello there')
  })

  it('handles single-quoted href attributes and leaves unparseable mailto unchanged', () => {
    expect(
      rewriteMailtoLinksInHtml("<a href='mailto:a@b.com?subject=Yo'>A</a>"),
    ).toContain('/mailto-bridge.html?to=a%40b.com&amp;subject=Yo')
    expect(rewriteMailtoLinksInHtml('<a href="mailto:">空</a>')).toBe(
      '<a href="mailto:">空</a>',
    )
  })

  it('integrates into sandbox srcDoc without enabling scripts', () => {
    const doc = buildSrcDoc('<a href="mailto:a@b.com">写邮件</a>', false)
    expect(doc).toContain('/mailto-bridge.html?to=a%40b.com')
    expect(doc).toContain("default-src 'none'")
  })
})

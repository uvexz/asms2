import { describe, expect, it } from 'vitest'

import {
  contentDisposition,
  safeContentType,
} from '#/server/mail/attachment-download'
import { presignGet, uriEncode } from '#/server/storage/s3'

const s = {
  endpoint: 'https://s3.amazonaws.com',
  region: 'us-east-1',
  bucket: 'examplebucket',
  accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  forcePathStyle: false,
}

describe('S3 SigV4 预签名', () => {
  it('与 AWS 官方文档示例签名一致', () => {
    // https://docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html
    const url = presignGet(s, 'test.txt', {
      expiresIn: 86400,
      now: new Date('2013-05-24T00:00:00Z'),
    })
    expect(url).toContain('https://examplebucket.s3.amazonaws.com/test.txt?')
    expect(url).toContain(
      'X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404',
    )
  })

  it('path-style 把 bucket 放进路径，中文键正确编码', () => {
    const url = presignGet({ ...s, forcePathStyle: true }, 'a/附件 1.pdf', {
      expiresIn: 60,
    })
    expect(
      url.startsWith(
        'https://s3.amazonaws.com/examplebucket/a/%E9%99%84%E4%BB%B6%201.pdf?',
      ),
    ).toBe(true)
  })

  it('uriEncode 按 RFC 3986', () => {
    expect(uriEncode("a b!'()*")).toBe('a%20b%21%27%28%29%2A')
    expect(uriEncode('x/y', false)).toBe('x/y')
  })
})

describe('下载响应头', () => {
  it('文件名 ASCII 兜底 + UTF-8 原名', () => {
    expect(contentDisposition('报告"1".pdf')).toBe(
      `attachment; filename="___1_.pdf"; filename*=UTF-8''%E6%8A%A5%E5%91%8A%221%22.pdf`,
    )
  })

  it('可执行/可渲染类型降级为二进制', () => {
    expect(safeContentType('text/html')).toBe('application/octet-stream')
    expect(safeContentType('image/svg+xml')).toBe('application/octet-stream')
    expect(safeContentType('application/pdf')).toBe('application/pdf')
    expect(safeContentType(null)).toBe('application/octet-stream')
  })
})

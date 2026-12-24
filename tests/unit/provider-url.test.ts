import { describe, expect, it } from 'vitest'

import { isPrivateHost, normalizeApiBaseUrl } from '#/server/mail/provider-url'

describe('isPrivateHost', () => {
  it('拦截本机域名与常见 IPv4 私网/回环/链路本地/共享地址段', () => {
    for (const host of [
      'localhost',
      'api.localhost',
      'printer.local',
      'service.internal',
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
    ]) {
      expect(isPrivateHost(host), host).toBe(true)
    }
  })

  it('拦截 IPv6 回环、未指定与 IPv4-compatible 压缩形态', () => {
    for (const host of [
      '::',
      '::1',
      '[::1]',
      '::7f00:1', // ::127.0.0.1 被 WHATWG URL 压缩后的形态
      '::a00:1', // ::10.0.0.1
      '::ffff:127.0.0.1',
      '::ffff:7f00:1', // ::ffff:127.0.0.1 的 hex 形态
      '::FFFF:7F00:1',
    ]) {
      expect(isPrivateHost(host), host).toBe(true)
    }
  })

  it('拦截完整 fe80::/10 链路本地、ULA、站点本地与组播段', () => {
    for (const host of [
      'fe80::1',
      'fe90::1',
      'febf::abcd',
      'fc00::1',
      'fd12:3456::1',
      'fec0::1',
      'ff02::1',
    ]) {
      expect(isPrivateHost(host), host).toBe(true)
    }
  })

  it('拦截 NAT64 / 6to4 嵌入私网 IPv4 的地址', () => {
    for (const host of [
      '64:ff9b::7f00:1', // NAT64 -> 127.0.0.1
      '64:ff9b::a00:1', // NAT64 -> 10.0.0.1
      '64:ff9b:1::dead', // RFC 8215 本地 NAT64 前缀
      '2002:7f00:1::', // 6to4 -> 127.0.0.1
      '2002:c0a8:101::', // 6to4 -> 192.168.1.1
    ]) {
      expect(isPrivateHost(host), host).toBe(true)
    }
  })

  it('放行公网 IPv4 / IPv6 与嵌入公网 IPv4 的转换地址', () => {
    for (const host of [
      'api.resend.com',
      '8.8.8.8',
      '172.32.0.1',
      '100.63.0.1',
      '2001:4860:4860::8888',
      '2606:4700:4700::1111',
      '::ffff:8.8.8.8',
      '64:ff9b::808:808', // NAT64 -> 8.8.8.8
      '2002:0808:0808::',
    ]) {
      expect(isPrivateHost(host), host).toBe(false)
    }
  })

  it('normalizeApiBaseUrl 在 URL 层同样拒绝上述 IPv6 变体', () => {
    for (const url of [
      'https://[febf::1]/v1',
      'https://[::7f00:1]/v1',
      'https://[64:ff9b::7f00:1]/v1',
      'https://[::ffff:127.0.0.1]/v1',
      'https://127.0.0.1/v1',
    ]) {
      expect(() => normalizeApiBaseUrl(url), url).toThrow(/本机或内网地址/)
    }
    expect(normalizeApiBaseUrl('https://[2001:4860:4860::8888]/v1/')).toBe(
      'https://[2001:4860:4860::8888]/v1',
    )
  })
})

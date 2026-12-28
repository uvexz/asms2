import { describe, expect, it } from 'vitest'

import { SUPPORTED_LOCALES } from '#/i18n/config'
import {
  getProviderGuides,
  interpolateGuideBlocks,
} from '#/components/admin/providers/guide'
import { PROVIDER_KINDS } from '#/components/admin/providers/constants'

describe('后台服务商配置指南', () => {
  it('三种语言都覆盖全部 PROVIDER_KINDS 且内容非空', () => {
    const expectedKinds = PROVIDER_KINDS.map((item) => item.id).sort()
    for (const locale of SUPPORTED_LOCALES) {
      const guides = getProviderGuides(locale)
      expect(Object.keys(guides).sort()).toEqual(expectedKinds)
      for (const kind of expectedKinds) {
        const guide = guides[kind]
        expect(guide.kind).toBe(kind)
        expect(guide.title.trim().length).toBeGreaterThan(0)
        expect(guide.summary.trim().length).toBeGreaterThan(0)
        expect(guide.capabilities.length).toBeGreaterThan(0)
        expect(guide.sections.length).toBeGreaterThanOrEqual(2)
        const ids = guide.sections.map((section) => section.id)
        expect(new Set(ids).size).toBe(ids.length)
        for (const section of guide.sections) {
          expect(section.title.trim().length).toBeGreaterThan(0)
          expect(section.blocks.length).toBeGreaterThan(0)
        }
      }
    }
  })

  it('非默认 locale 归一到对应语言指南', () => {
    expect(getProviderGuides('zh-Hant-HK').vps.title).toContain('指南')
    expect(getProviderGuides('en-US').vps.title).toContain('Guide')
    expect(getProviderGuides(undefined).vps.title).toContain('指南')
  })

  it('VPS 指南包含 amd64/arm64 安装、反代、同步与死信重放关键命令', () => {
    const vps = getProviderGuides('zh-CN').vps
    const allCode = vps.sections
      .flatMap((section) => section.blocks)
      .filter((block) => block.type === 'code')
      .map((block) => block.code)
      .join('\n')
    expect(allCode).toContain('asms2-vps-agent-linux-amd64')
    expect(allCode).toContain('asms2-vps-agent-linux-arm64')
    expect(allCode).toContain('sha256sum -c -')
    expect(allCode).toContain('ASMS_VPS_API_TOKEN')
    expect(allCode).toContain('client_max_body_size 45m;')
    expect(allCode).toContain('/v1/status')
    expect(allCode).toContain('/v1/webhooks/replay-dead')
  })

  it('上下文占位符在所有 block 类型里都能被替换', () => {
    const blocks = interpolateGuideBlocks(
      [
        { type: 'p', text: '地址 {origin} / {apiBaseUrl} / {publicHostname}' },
        { type: 'list', items: ['{origin}'] },
        {
          type: 'steps',
          items: [{ title: '{publicHostname}', text: '{apiBaseUrl}' }],
        },
        {
          type: 'code',
          label: '{origin}',
          code: 'curl {apiBaseUrl}/v1/status',
        },
        {
          type: 'table',
          headers: ['{origin}'],
          rows: [['{publicHostname}']],
        },
        { type: 'callout', tone: 'info', text: '{origin}' },
      ],
      {
        origin: 'https://app.test',
        apiBaseUrl: 'https://agent.test',
        publicHostname: 'mx.test',
      },
    )
    const serialized = JSON.stringify(blocks)
    expect(serialized).not.toContain('{origin}')
    expect(serialized).not.toContain('{apiBaseUrl}')
    expect(serialized).not.toContain('{publicHostname}')
    expect(serialized).toContain('https://app.test')
    expect(serialized).toContain('https://agent.test')
    expect(serialized).toContain('mx.test')
  })
})

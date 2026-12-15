import { describe, expect, it } from 'vitest'

import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from '#/i18n/config'
import { NAMESPACES, resources } from '#/i18n/resources'
import type { Locale } from '#/i18n/config'

/** 把翻译资源拍平成 `路径 -> 叶子值`，数组按索引展开参与对齐检查 */
function flattenLeaves(value: unknown, prefix = ''): Record<string, unknown> {
  if (Array.isArray(value)) {
    const out: Record<string, unknown> = {}
    value.forEach((item, index) => {
      Object.assign(out, flattenLeaves(item, `${prefix}[${index}]`))
    })
    return out
  }
  if (typeof value === 'string') return { [prefix]: value }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, nested] of Object.entries(value)) {
      Object.assign(
        out,
        flattenLeaves(nested, prefix ? `${prefix}.${key}` : key),
      )
    }
    return out
  }
  return { [prefix]: value }
}

function leavesOf(locale: Locale, namespace: string): Record<string, unknown> {
  return flattenLeaves(
    resources[locale][namespace as keyof typeof resources.en],
  )
}

function placeholdersOf(value: unknown): string[] {
  const text = String(value)
  return [
    ...new Set([...text.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((m) => m[1])),
  ].sort()
}

describe('i18n 资源完整性', () => {
  it('默认语言在受支持列表内', () => {
    expect(SUPPORTED_LOCALES).toContain(DEFAULT_LOCALE)
    expect([...SUPPORTED_LOCALES].sort()).toEqual(['en', 'zh-CN', 'zh-TW'])
  })

  it('NAMESPACES 覆盖所有语言的全部命名空间', () => {
    const nsList = [...NAMESPACES].sort()
    for (const locale of SUPPORTED_LOCALES) {
      expect(Object.keys(resources[locale]).sort()).toEqual(nsList)
    }
  })

  it('三种语言的 key 集合完全一致', () => {
    const base = 'zh-CN' as const
    for (const namespace of NAMESPACES) {
      const baseKeys = Object.keys(leavesOf(base, namespace)).sort()
      expect(baseKeys.length).toBeGreaterThan(0)
      for (const locale of SUPPORTED_LOCALES) {
        expect(
          Object.keys(leavesOf(locale, namespace)).sort(),
          `${locale}:${namespace}`,
        ).toEqual(baseKeys)
      }
    }
  })

  it('所有叶子都是非空字符串', () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const namespace of NAMESPACES) {
        for (const [path, value] of Object.entries(
          leavesOf(locale, namespace),
        )) {
          const label = `${locale}:${namespace}:${path}`
          expect(typeof value, label).toBe('string')
          expect(String(value).trim(), label).not.toBe('')
        }
      }
    }
  })

  it('同一 key 在各语言中的插值变量一致', () => {
    const base = 'zh-CN' as const
    for (const namespace of NAMESPACES) {
      const baseLeaves = leavesOf(base, namespace)
      for (const locale of SUPPORTED_LOCALES) {
        const leaves = leavesOf(locale, namespace)
        for (const [path, value] of Object.entries(baseLeaves)) {
          expect(
            placeholdersOf(leaves[path]),
            `${locale}:${namespace}:${path}`,
          ).toEqual(placeholdersOf(value))
        }
      }
    }
  })
})

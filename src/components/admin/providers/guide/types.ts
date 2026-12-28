import type { ProviderKind } from '../constants'

export type GuideBlock =
  | { type: 'p'; text: string }
  | { type: 'list'; items: string[] }
  | { type: 'steps'; items: { title: string; text: string }[] }
  | { type: 'code'; label?: string; code: string }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'callout'; tone: 'info' | 'warning'; text: string }

export interface GuideSection {
  id: string
  title: string
  blocks: GuideBlock[]
}

export interface ProviderGuide {
  kind: ProviderKind
  title: string
  summary: string
  capabilities: string[]
  sections: GuideSection[]
}

export type ProviderGuideMap = Record<ProviderKind, ProviderGuide>

/** 替换文档示例中的上下文占位符：{origin}、{apiBaseUrl}、{publicHostname} */
export interface GuideTokens {
  origin: string
  apiBaseUrl: string
  publicHostname: string
}

export function interpolateGuideText(
  text: string,
  tokens: GuideTokens,
): string {
  return text
    .replaceAll('{origin}', tokens.origin)
    .replaceAll('{apiBaseUrl}', tokens.apiBaseUrl)
    .replaceAll('{publicHostname}', tokens.publicHostname)
}

export function interpolateGuideBlocks(
  blocks: GuideBlock[],
  tokens: GuideTokens,
): GuideBlock[] {
  return blocks.map((block) => {
    switch (block.type) {
      case 'p':
      case 'callout':
        return { ...block, text: interpolateGuideText(block.text, tokens) }
      case 'list':
        return {
          ...block,
          items: block.items.map((item) =>
            interpolateGuideText(item, tokens),
          ),
        }
      case 'steps':
        return {
          ...block,
          items: block.items.map((item) => ({
            title: interpolateGuideText(item.title, tokens),
            text: interpolateGuideText(item.text, tokens),
          })),
        }
      case 'code':
        return {
          ...block,
          label: block.label
            ? interpolateGuideText(block.label, tokens)
            : undefined,
          code: interpolateGuideText(block.code, tokens),
        }
      case 'table':
        return {
          ...block,
          headers: block.headers.map((item) =>
            interpolateGuideText(item, tokens),
          ),
          rows: block.rows.map((row) =>
            row.map((cell) => interpolateGuideText(cell, tokens)),
          ),
        }
    }
  })
}

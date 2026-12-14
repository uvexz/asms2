/**
 * 推荐的免费 System One（Jev 兼容）决策模型提供商。
 * 纯展示用常量，可安全导入客户端组件。
 */
export interface SpamProviderPreset {
  id: string
  name: string
  description: string
  baseUrl: string
  model: string
  freeNote: string
  signupUrl: string
}

export const SPAM_PROVIDER_PRESETS: SpamProviderPreset[] = [
  {
    id: 'vllm-sr',
    name: 'System Duo（vLLM Semantic Router）',
    description: '开源的 d3 系列决策模型，毫秒级判定，支持文本、图片和视频。',
    baseUrl: 'https://app.vllm-sr.ai',
    model: 'vllm-sr/d3-flash',
    freeNote: '免费研究用 Key，一键创建、无需账号',
    signupUrl: 'https://app.vllm-sr.ai/keys',
  },
  {
    id: 'codiv',
    name: 'Codiv',
    description:
      '提供 Perplexity Decider 与 DiffusionGemma 等开源 System One 模型。',
    baseUrl: 'https://api.codiv.ai',
    model: 'pplx-decider-v1.3',
    freeNote: '每个账号每天 500 万 tokens 免费额度',
    signupUrl: 'https://codiv.ai/signup',
  },
]

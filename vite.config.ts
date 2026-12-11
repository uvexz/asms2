import { defineConfig } from 'vite'
import type { Plugin } from 'vite'
import { devtools } from '@tanstack/devtools-vite'

import { tanstackStart } from '@tanstack/react-start/plugin/vite'

import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { nitro } from 'nitro/vite'

import { artResponse } from './src/server/art.ts'

/**
 * 打包期日志里确认无害、无需人工处理的 code。
 *
 * - `MODULE_LEVEL_DIRECTIVE`：react-router / react-query / framer-motion 为兼容
 *   Next.js RSC 在模块首行写了 "use client"。本项目不是 RSC 运行时，这条指令
 *   不参与任何逻辑，rolldown 丢弃它是预期行为——但每个文件都会报一条（近百条）。
 * - 其余四个是 nitro 默认就会忽略的 code，这里覆盖 onwarn 后需要自己保留。
 */
const IGNORED_BUILD_WARNING_CODES = new Set([
  'EVAL',
  'CIRCULAR_DEPENDENCY',
  'THIS_IS_UNDEFINED',
  'EMPTY_BUNDLE',
  'MODULE_LEVEL_DIRECTIVE',
])

/** 打包日志的最小结构，避免直接依赖 rollup/rolldown 的内部类型。 */
type BundlerWarning = {
  code?: string
  message: string
}

type BundlerLogLevel = 'debug' | 'info' | 'warn'

/**
 * 开发环境给 `/api/auth-art/:slot` 补一条中间件。
 *
 * nitro 的 vite 插件会把带 `sec-fetch-dest` 的子资源请求当成静态文件直接放行给
 * Vite，`<img>` 因此打不到 SSR 路由，只会拿到 404。线上没有这层判断，所以这里
 * 提前接住同一份 `artResponse`，dev 和生产行为一致，不用维护两套实现。
 */
function authArtDevServer(): Plugin {
  return {
    name: 'asms2:auth-art-dev',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/auth-art', (req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') return next()
        const slot = (req.url ?? '/')
          .split(/[?#]/)[0]
          .split('/')
          .filter(Boolean)
          .pop()
        void artResponse(slot)
          .then(async (response) => {
            res.statusCode = response.status
            response.headers.forEach((value, key) => res.setHeader(key, value))
            res.end(Buffer.from(await response.arrayBuffer()))
          })
          .catch(next)
      })
    },
  }
}

const config = defineConfig({
  resolve: { tsconfigPaths: true },
  environments: {
    // 只作用于浏览器构建：Nitro 的 server 产物自己按 node_modules 分块，
    // 把 vendor 组塞给它只会打乱它自己的 chunk 命名。
    client: {
      build: {
        rolldownOptions: {
          output: {
            // 入口 chunk 原来把 React、路由和 Toaster 的动画库都装在一起，超过
            // 500 kB 触发构建告警。把 React 与 motion 拆成独立 vendor chunk：
            // 两者版本稳定、体积大，独立 hash 也能让它们跨发布复用缓存。
            codeSplitting: {
              groups: [
                {
                  name: 'motion',
                  test: /[\\/]node_modules[\\/](motion|motion-dom|motion-utils|framer-motion)[\\/]/,
                },
                {
                  name: 'react-dom',
                  test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/,
                },
              ],
            },
          },
        },
      },
    },
  },
  plugins: [
    devtools(),
    authArtDevServer(),
    nitro({
      compressPublicAssets: { gzip: true, brotli: true },
      plugins: ['./src/server/plugins/request-timing.ts'],
      routeRules: {
        // 构建产物带有内容 hash，支持永久不可变强缓存
        '/assets/**': {
          headers: { 'cache-control': 'public, max-age=31536000, immutable' },
        },
        // 静态站点图标缓存 1 天
        '/favicon*': { headers: { 'cache-control': 'public, max-age=86400' } },
        '/android-chrome*': {
          headers: { 'cache-control': 'public, max-age=86400' },
        },
        '/apple-touch-icon.png': {
          headers: { 'cache-control': 'public, max-age=86400' },
        },
        // 首页 SSR 含 session 登录态按钮，禁止共享缓存避免串态
        '/': { headers: { 'cache-control': 'private, no-store' } },
        // 个性化页面绝不进共享缓存；前面加 CDN 时也不会误缓存别人的邮箱
        '/mail': { headers: { 'cache-control': 'private, no-store' } },
        '/mail/**': { headers: { 'cache-control': 'private, no-store' } },
        '/admin': { headers: { 'cache-control': 'private, no-store' } },
        '/admin/**': { headers: { 'cache-control': 'private, no-store' } },
        '/settings': { headers: { 'cache-control': 'private, no-store' } },
        '/settings/**': { headers: { 'cache-control': 'private, no-store' } },
        // 旧路径 307 到 /settings/api，同样不能进共享缓存
        '/apis': { headers: { 'cache-control': 'private, no-store' } },
        '/login': { headers: { 'cache-control': 'private, no-store' } },
        '/register': { headers: { 'cache-control': 'private, no-store' } },
        '/forgot-password': {
          headers: { 'cache-control': 'private, no-store' },
        },
        '/reset-password': {
          headers: { 'cache-control': 'private, no-store' },
        },
        '/verify-email': { headers: { 'cache-control': 'private, no-store' } },
        // API 响应一律不进入共享缓存(包括报错与鉴权失败)
        '/api/**': { headers: { 'cache-control': 'private, no-store' } },
        // 唯一的例外：认证页那张每日一图是公开的装饰图，不带任何用户数据，
        // 需要浏览器与 CDN 缓存，否则每次打开登录页都要回源一次 Bing。
        // 写在 `/api/**` 之后，用同名头覆盖它的 no-store。
        '/api/auth-art/**': {
          headers: {
            'cache-control':
              'public, max-age=3600, stale-while-revalidate=43200',
          },
        },
      },
      rollupConfig: {
        external: [/^@sentry\//],
        onwarn(
          warning: BundlerWarning,
          defaultHandler: (warning: BundlerWarning) => void,
        ) {
          if (warning.code && IGNORED_BUILD_WARNING_CODES.has(warning.code)) {
            return
          }
          defaultHandler(warning)
        },
        // nitro 内部给 node_modules 分组用的是 `name: (id) => ...` 且没设 debugName，
        // rolldown 因此提示计时报告无法识别分组。分组逻辑在 nitro 里，改动它等于
        // 接管产物分块命名，收益不抵风险，这里只静默这条提示本身。
        onLog(
          level: BundlerLogLevel,
          log: BundlerWarning,
          defaultHandler: (level: BundlerLogLevel, log: BundlerWarning) => void,
        ) {
          if (log.message.includes('codeSplitting.groups[0].debugName')) return
          defaultHandler(level, log)
        },
      },
    }),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
  ],
})

export default config

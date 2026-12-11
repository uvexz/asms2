import { createFileRoute } from '@tanstack/react-router'

import { artResponse } from '#/server/art'

/**
 * 认证卡插画的图片出口：`/api/auth-art/0|1|2` 依次是今天、昨天、前天。
 *
 * 浏览器只认识这三个固定地址，所以组件不用先拿列表再换图，SSR 出来的就是
 * 最终地址；换天由服务端缓存自然带过去。取图、缓存与降级都在
 * `artResponse` 里，这里只做路由。
 */
export const Route = createFileRoute('/api/auth-art/$slot')({
  server: {
    handlers: {
      GET: async ({ params }) => artResponse(params.slot),
    },
  },
})

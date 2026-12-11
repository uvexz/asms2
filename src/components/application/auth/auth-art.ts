import type { AuthMediaSlide } from '#/components/application/auth/auth-media-carousel'

/**
 * 登录/注册卡右侧的插画：Bing 每日一图，每天自动换。
 *
 * 组件只认这三个固定地址，`/api/auth-art/{0,1,2}` 由服务端解析成今天、
 * 昨天、前天的图并转给浏览器（见 `src/server/art.ts`）。因此在页面里既不会
 * 出现“先渲染本地图再换成新图”的闪动，也不用把 Bing 的临时地址写死在这儿。
 *
 * 服务端拿不到图时，这三个地址会 302 到 `public/auth/*.webp`——仓库里那三张
 * 静态图是兜底，不是主用图。
 *
 * 纯装饰：面板里的图不携带表单需要的信息，因此不写 alt，读屏会跳过它。
 */
export const AUTH_MEDIA_SLIDES: AuthMediaSlide[] = [
  { src: '/api/auth-art/0' },
  { src: '/api/auth-art/1' },
  { src: '/api/auth-art/2' },
]

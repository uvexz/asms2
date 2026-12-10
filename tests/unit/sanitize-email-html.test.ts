/**
 * 邮件 HTML 净化的回归测试。
 *
 * 覆盖两层防线里服务端这一层（另一层是前端 sandbox iframe + CSP）：
 *   - 必须剥离：脚本、事件属性、危险协议、以及能在 iframe 内做全屏遮罩的 CSS；
 *   - 必须保留：正常邮件排版依赖的样式与内联图片，否则是功能回归。
 */
import { describe, expect, it } from 'vitest'

import { sanitizeEmailHtml } from '#/server/mail/content'

/** [用例名, 输入, 输出必须满足的断言] */
const stripCases: Array<[string, string, (out: string) => boolean]> = [
  [
    'position:fixed 全屏遮罩',
    '<div style="position:fixed;top:0;left:0;width:100vw;height:100vh;background:url(https://evil/x)">hi</div>',
    (out) => !/position|fixed|100vw|100vh|url\(/i.test(out),
  ],
  [
    'z-index / transform / opacity',
    '<div style="z-index:9999;transform:translate(0,0);opacity:0.01">x</div>',
    (out) => !/z-index|transform|translate|opacity/i.test(out),
  ],
  [
    'background-image url()',
    '<div style="background-image:url(https://evil/x.png)">x</div>',
    (out) => !/background-image|url\(/i.test(out),
  ],
  [
    'background 简写带 url()',
    '<td style="background:url(https://evil/x.png) no-repeat">x</td>',
    (out) => !/url\(/i.test(out),
  ],
  [
    'color 里塞 url()',
    '<div style="color:url(https://evil/x)">x</div>',
    (out) => !/url\(/i.test(out),
  ],
  [
    'width / height 用视口单位',
    '<div style="width:100vw;height:100vh">x</div>',
    (out) => !/vw|vh/i.test(out),
  ],
  [
    'calc() 嵌套视口单位',
    '<div style="width:calc(100vw - 10px)">x</div>',
    (out) => !/vw/i.test(out),
  ],
  [
    '属性名大写绕过',
    '<div style="POSITION:fixed;Z-INDEX:9">x</div>',
    (out) => !/position|z-index/i.test(out),
  ],
  [
    '厂商前缀绕过',
    '<div style="-webkit-transform:scale(9);-moz-binding:url(https://evil/x)">x</div>',
    (out) => !/transform|binding|url\(/i.test(out),
  ],
  [
    'content / animation / filter / pointer-events',
    '<div style="content:&quot;x&quot;;animation:spin 1s;filter:blur(9px);pointer-events:none">x</div>',
    (out) => !/content|animation|filter|pointer-events/i.test(out),
  ],
  [
    'style 语法不可解析 → 整个属性丢弃',
    '<div style="color:red;;;}}}}">x</div>',
    (out) => !/style=/i.test(out),
  ],
  [
    'javascript: href',
    '<a href="javascript:alert(1)">x</a>',
    (out) => !/javascript/i.test(out),
  ],
  [
    'data:text/html href',
    '<a href="data:text/html;base64,PHNjcmlwdD4=">x</a>',
    (out) => !/data:/i.test(out),
  ],
  [
    'onerror 事件属性',
    '<img src=x onerror=alert(1)>',
    (out) => !/onerror/i.test(out),
  ],
  [
    'script 标签注入',
    '</body></html><script>alert(1)</script>',
    (out) => !/script/i.test(out),
  ],
  [
    'srcset 里的危险协议被逐个剔除',
    '<img srcset="javascript:alert(1) 1x, https://ok/x.png 2x">',
    (out) => !/javascript/i.test(out) && /https:\/\/ok\/x\.png 2x/.test(out),
  ],
]

/** [用例名, 输入, 输出必须匹配的正则] */
const keepCases: Array<[string, string, RegExp]> = [
  ['color 保留', '<div style="color:#ff0000">x</div>', /color:#ff0000/],
  [
    'rgb() 保留',
    '<div style="color:rgb(1, 2, 3)">x</div>',
    /color:rgb\(1, 2, 3\)/,
  ],
  [
    'font-family 保留',
    '<div style="font-family:&quot;Helvetica Neue&quot;, Arial, sans-serif">x</div>',
    /font-family/,
  ],
  ['margin 简写保留', '<div style="margin:0 auto">x</div>', /margin:0 auto/],
  ['margin auto 保留', '<div style="margin:auto">x</div>', /margin:auto/],
  [
    'letter-spacing normal 保留',
    '<div style="letter-spacing:normal">x</div>',
    /letter-spacing:normal/,
  ],
  [
    'border-radius 四值简写保留',
    '<div style="border-radius:4px 4px 0 0">x</div>',
    /border-radius:4px 4px 0 0/,
  ],
  [
    'vertical-align 关键字保留',
    '<td style="vertical-align:middle">x</td>',
    /vertical-align:middle/,
  ],
  [
    'padding 简写保留',
    '<div style="padding:8px 16px">x</div>',
    /padding:8px 16px/,
  ],
  [
    'border 简写保留',
    '<div style="border:1px solid #cccccc">x</div>',
    /border:1px solid #cccccc/,
  ],
  [
    'text-align 保留',
    '<div style="text-align:center">x</div>',
    /text-align:center/,
  ],
  ['width 百分比保留', '<img src="cid:x" style="width:100%">', /width:100%/],
  [
    'background-color 保留',
    '<td style="background-color:#eeeeee">x</td>',
    /background-color:#eeeeee/,
  ],
  [
    'line-height 保留',
    '<div style="line-height:1.6">x</div>',
    /line-height:1\.6/,
  ],
  [
    'a 自动补 target/rel',
    '<a href="https://a.com">x</a>',
    /rel="noopener noreferrer nofollow"/,
  ],
  ['cid 内联图片保留', '<img src="cid:abc">', /src="cid:abc"/],
  [
    'base64 内联图片保留',
    '<img src="data:image/png;base64,iVBORw0KGgo=">',
    /src="data:image\/png/,
  ],
]

describe('sanitizeEmailHtml', () => {
  for (const [name, input, check] of stripCases) {
    it(`剥离：${name}`, () => {
      const out = sanitizeEmailHtml(input)
      expect(check(out), `输出仍含危险片段：${out}`).toBe(true)
    })
  }

  for (const [name, input, pattern] of keepCases) {
    it(`保留：${name}`, () => {
      const out = sanitizeEmailHtml(input)
      expect(pattern.test(out), `输出丢了正常内容：${out}`).toBe(true)
    })
  }
})
